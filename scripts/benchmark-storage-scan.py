"""Read directory metadata through rooted descriptors. Never open regular files."""
import errno
import json
import os
import stat
import sys

CATEGORIES = ("runtime", "work", "preserved", "unknown")
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
MAX_ENTRIES, MAX_DEPTH = 100_000, 64
MAX_SAFE = (1 << 53) - 1
MARKER_ROOTS = (
    ("evidence", "campaigns"), ("launcher-leases",),
    ("temp", "preparation-locks"), ("temp", "source-snapshot-locks"),
)


def classify(parts):
    if parts[0] in ("evidence", "source-snapshots", "launcher-logs"):
        return "preserved"
    if parts[0] in ("bench", "fixtures") or parts == ("launcher-install.json",):
        return "runtime"
    if parts[0] == "temp" or parts[:2] == ("work", "campaigns"):
        return "work"
    return "unknown"


def below(parts, root):
    return parts[:len(root)] == root


def related(parts, root):
    return below(parts, root) or below(root, parts)


def marker(parts):
    parts = tuple(part.casefold() for part in parts)
    return parts == (".launcher-install.lock",) or (
        (parts[-1] == ".lock" or parts[-1].endswith(".lease"))
        and any(below(parts, root) for root in MARKER_ROOTS)
    )


def open_checkout(repo):
    # Even the already-canonical checkout path may change between parent and helper.
    # Open every component relative to the previous pinned directory, never by joined path.
    if not os.path.isabs(repo):
        raise ValueError("checkout path must be absolute")
    fd = os.open("/", FLAGS)
    try:
        for part in repo.split("/"):
            if part:
                if part in (".", ".."):
                    raise ValueError("checkout path must be canonical")
                child = os.open(part, FLAGS, dir_fd=fd)
                os.close(fd)
                fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def identity(metadata):
    return (metadata.st_dev, metadata.st_ino)


def stamp(metadata):
    return (*identity(metadata), metadata.st_ctime_ns, metadata.st_mtime_ns)


def scan(repo, campaign):
    report = {
        "schemaVersion": 1, "campaign": campaign, "scanStatus": "complete",
        "ownership": "unverified", "cleanupAuthorized": False,
        "measurement": "logical-bytes", "observedBytes": 0,
        "totalLogicalBytes": None, "entries": 0, "ownershipMarkers": 0,
        "categories": {key: {"files": 0, "observedBytes": 0} for key in CATEGORIES},
        "gaps": {},
    }
    files = {}
    found_campaign = False
    halted = False
    scope = tuple((kind, "campaigns", campaign) for kind in ("evidence", "work")) if campaign else ()
    required_dirs = {
        root[:length] for root in (*scope, *MARKER_ROOTS)
        for length in range(1, len(root) + 1)
    }

    def gap(reason):
        report["gaps"][reason] = report["gaps"].get(reason, 0) + 1

    def error(exc):
        reason = errno.errorcode.get(exc.errno, "IO_ERROR")
        gap(reason if reason in ("EACCES", "EPERM", "ENOENT", "ENOTDIR", "ELOOP") else "IO_ERROR")

    def walk(fd, parent=()):
        nonlocal found_campaign, halted
        if halted:
            return
        if len(parent) > MAX_DEPTH:
            gap("DEPTH_LIMIT")
            return
        if parent in scope:
            found_campaign = True
        before = stamp(os.fstat(fd))
        try:
            with os.scandir(fd) as stream:
                for entry in stream:
                    if report["entries"] >= MAX_ENTRIES:
                        gap("ENTRY_LIMIT")
                        halted = True
                        break
                    report["entries"] += 1
                    parts = (*parent, entry.name)
                    folded = tuple(part.casefold() for part in parts)
                    has_marker = marker(parts)
                    measured = campaign is None or any(below(parts, root) for root in scope)
                    if campaign and not has_marker and not any(
                        related(folded, root) for root in (*scope, *MARKER_ROOTS)
                    ):
                        continue
                    if has_marker:
                        report["ownershipMarkers"] += 1
                    if folded != parts and folded in required_dirs:
                        gap("NONCANONICAL_DIRECTORY")
                    try:
                        # Keep Python's reversible filename encoding through the descriptor-relative lookup.
                        info = os.stat(entry.name, dir_fd=fd, follow_symlinks=False)
                        if stat.S_ISLNK(info.st_mode):
                            gap("SYMLINK")
                        elif stat.S_ISDIR(info.st_mode):
                            child = os.open(entry.name, FLAGS, dir_fd=fd)
                            try:
                                if identity(os.fstat(child)) != identity(info):
                                    gap("DIRECTORY_CHANGED")
                                else:
                                    walk(child, parts)
                            finally:
                                os.close(child)
                        elif not stat.S_ISREG(info.st_mode):
                            gap("NON_REGULAR_ENTRY")
                        elif folded in required_dirs:
                            gap("EXPECTED_DIRECTORY")
                        elif measured:
                            record(info, "preserved" if has_marker else classify(parts))
                    except OSError as exc:
                        error(exc)
                    if halted:
                        break
        except OSError as exc:
            error(exc)
        if before != stamp(os.fstat(fd)):
            gap("DIRECTORY_CHANGED")

    def record(info, kind):
        key = identity(info)
        proof = (info.st_size, info.st_nlink, stamp(info))
        seen = files.get(key)
        if seen is None:
            files[key] = [proof, {kind}, 1, False]
        elif seen[0] != proof:
            gap("FILE_CHANGED")
            seen[3] = True
        else:
            seen[1].add(kind)
            seen[2] += 1

    descriptors = []
    runtime_absent = False
    try:
        descriptors.append(open_checkout(repo))
        parent_stamps = []
        for part in ("benchmark-temp", "benchmark-v2"):
            parent_stamps.append(stamp(os.fstat(descriptors[-1])))
            try:
                descriptors.append(os.open(part, FLAGS, dir_fd=descriptors[-1]))
            except FileNotFoundError:
                runtime_absent = True
                break
        if not runtime_absent:
            walk(descriptors[-1])
        for parent_fd, evidence in zip(descriptors, parent_stamps):
            if stamp(os.fstat(parent_fd)) != evidence:
                gap("DIRECTORY_CHANGED")
    except OSError as exc:
        error(exc)
    finally:
        for fd in reversed(descriptors):
            os.close(fd)

    for (size, links, _), kinds, count, changed in files.values():
        if changed:
            continue
        kind = ("preserved" if "preserved" in kinds else
                next(iter(kinds)) if count == links and len(kinds) == 1 else "unknown")
        if size + report["observedBytes"] > MAX_SAFE:
            gap("UNREPRESENTABLE_SIZE")
            continue
        report["categories"][kind]["files"] += 1
        report["categories"][kind]["observedBytes"] += size
        report["observedBytes"] += size

    if report["ownershipMarkers"]:
        report["ownership"] = "active-or-uncertain"
    if report["gaps"]:
        report["scanStatus"] = "partial"
    elif runtime_absent:
        report["scanStatus"] = "runtime-absent"
        report["totalLogicalBytes"] = 0
    elif campaign and not found_campaign:
        report["scanStatus"] = "campaign-not-found"
    elif not report["ownershipMarkers"]:
        report["totalLogicalBytes"] = report["observedBytes"]
    return report


if __name__ == "__main__":
    print(json.dumps(scan(sys.argv[1], sys.argv[2] or None), sort_keys=False))
