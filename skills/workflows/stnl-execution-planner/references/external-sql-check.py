"""Check an approved SQL Server target and run one reviewed assertion."""

import argparse
import os
from pathlib import Path
import re
import stat
import sys

HOST = re.compile(r"(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*")
NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.$@-]{0,127}")
TABLE = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,127}\.[A-Za-z_][A-Za-z0-9_]{0,127}")
PROBE = """SELECT CONVERT(nvarchar(128),SERVERPROPERTY(N'ServerName')),
    DB_NAME(), ORIGINAL_LOGIN(), HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'CONNECT'),
    CASE WHEN CAST(? AS nvarchar(257)) = N'' THEN 1
    ELSE HAS_PERMS_BY_NAME(CAST(? AS nvarchar(257)), N'OBJECT', N'SELECT') END"""
LIMIT = 1024 * 1024
SECRET_LIMIT = 4096
SECRET_FILE = "STNL_EXTERNAL_SQL_SECRET_FILE"
MESSAGES = {
    "configuration": "Use the reviewed endpoint, SQL identity and UTF-8 assertion file.",
    "credential-missing": "Supply a private verifier secret file through STNL_EXTERNAL_SQL_SECRET_FILE.",
    "credential-inaccessible": "Use a verifier-owned regular secret file with no group or other access.",
    "credential-unsupported": "The secret cannot be represented by this ODBC profile.",
    "client-unavailable": "Provide pyodbc and Microsoft ODBC Driver 18 in the verifier.",
    "endpoint-unreachable": "Check reachability and certificate trust for the approved endpoint.",
    "permission-denied": "Check the verifier login and its declared access to the database and object.",
    "wrong-target": "The server, database or authenticated login differs from the reviewed target.",
    "probe-failed": "The identity and permission check could not be completed.",
    "assertion-failed": "The assertion must return a single integer row with value 1.",
    "assertion-error": "The reviewed SQL assertion could not complete.",
    "cleanup-failed": "Rollback or session closure could not be confirmed.",
}


class Failure(Exception):
    pass


class Parser(argparse.ArgumentParser):
    def error(self, _):
        raise Failure("configuration")


def approved_arguments(argv):
    parser = Parser(allow_abbrev=False, add_help=False)
    for key in ("host", "port", "database", "login", "expected-server", "check"):
        parser.add_argument("--" + key, required=True)
    parser.add_argument("--require-select", default="")
    args = parser.parse_args(argv)
    if not (HOST.fullmatch(args.host) and re.fullmatch(r"[0-9]{1,5}", args.port)
            and 1 <= int(args.port) <= 65535 and NAME.fullmatch(args.database)
            and NAME.fullmatch(args.login) and len(args.expected_server) <= 128
            and all(NAME.fullmatch(p) for p in args.expected_server.split("\\", 1))
            and (not args.require_select or TABLE.fullmatch(args.require_select))):
        raise Failure("configuration")
    return args


def read_secret():
    filename = os.environ.get(SECRET_FILE)
    if not filename:
        raise Failure("credential-missing")
    if not Path(filename).is_absolute():
        raise Failure("credential-inaccessible")
    try:
        with os.fdopen(os.open(filename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as handle:
            meta = os.fstat(handle.fileno())
            if (not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.geteuid()
                    or meta.st_mode & 0o077 or meta.st_nlink != 1):
                raise Failure("credential-inaccessible")
            raw = handle.read(SECRET_LIMIT + 1)
    except OSError:
        raise Failure("credential-inaccessible") from None
    if not raw:
        raise Failure("credential-missing")
    if len(raw) > SECRET_LIMIT:
        raise Failure("credential-unsupported")
    try:
        return raw.decode("utf-8")
    except UnicodeError:
        raise Failure("credential-unsupported") from None


def connection_string(args, password):
    if "}" in password or any(ord(c) < 32 or ord(c) == 127 for c in password):
        raise Failure("credential-unsupported")
    return ("Driver={ODBC Driver 18 for SQL Server};"
            f"Server=tcp:{args.host},{int(args.port)};Database={args.database};"
            f"UID={args.login};PWD={{{password}}};Authentication=SqlPassword;"
            "Encrypt=yes;TrustServerCertificate=no;ConnectRetryCount=0;"
            "TransparentNetworkIPResolution=Disabled;MultiSubnetFailover=no")


def assertion_bytes(path):
    with Path(path).open("rb") as handle:
        data = handle.read(LIMIT + 1)
    if not data.strip() or len(data) > LIMIT or b"\0" in data:
        raise Failure("configuration")
    return data.decode("utf-8-sig")


def classify(error, stage):
    state = error.args[0] if error.args and isinstance(error.args[0], str) else ""
    if state.startswith("IM"):
        return "client-unavailable"
    if state in ("28000", "42501") or (
        state in ("42000", "08004") and any(isinstance(part, str)
        and re.search(r"\((?:229|230|916|4060|15151|18452|18456)\)", part)
        for part in error.args[1:])
    ):
        return "permission-denied"
    if stage == "connect" and (state in ("HYT00", "HYT01", "S1T00") or state.startswith("08")):
        return "endpoint-unreachable"
    return "assertion-error" if stage == "assertion" else "probe-failed"


def verify(args, assertion, dsn, driver):
    driver.pooling = False
    connection = None
    stage, failure = "connect", None
    try:
        connection = driver.connect(dsn, autocommit=False, timeout=5)
        stage = "probe"
        connection.timeout = 5
        cursor = connection.cursor()
        cursor.execute(PROBE, args.require_select, args.require_select)
        row = cursor.fetchone()
        if row is None or len(row) != 5 or cursor.fetchone() is not None or cursor.nextset():
            raise Failure("probe-failed")
        if tuple(row[:3]) != (args.expected_server, args.database, args.login):
            raise Failure("wrong-target")
        if row[3] != 1 or row[4] != 1:
            raise Failure("permission-denied")
        cursor.close()

        stage = "assertion"
        connection.timeout = 0  # Outer reviewed check budget still applies.
        cursor = connection.cursor()
        cursor.execute(assertion)
        result = cursor.fetchone()
        if (result is None or len(result) != 1 or type(result[0]) is not int
                or result[0] != 1 or cursor.fetchone() is not None or cursor.nextset()):
            raise Failure("assertion-failed")
        cursor.close()
    except Failure as error:
        failure = error.args[0]
    except driver.Error as error:
        failure = classify(error, stage)
    finally:
        if connection is not None:
            try:
                connection.rollback()
            except driver.Error:
                failure = failure or "cleanup-failed"
            finally:
                try:
                    connection.close()
                except driver.Error:
                    failure = failure or "cleanup-failed"
    if failure:
        raise Failure(failure)


def main(argv=None):
    stage = "configuration"
    try:
        args = approved_arguments(sys.argv[1:] if argv is None else argv)
        statement = assertion_bytes(args.check)
        dsn = connection_string(args, read_secret())
        stage = "client-unavailable"
        import pyodbc
        stage = "probe-failed"
        verify(args, statement, dsn, pyodbc)
    except Failure as error:
        code = error.args[0]
    except Exception:
        # Driver errors, paths and arguments can contain connection data.
        code = stage
    else:
        print("STNL_EXTERNAL_SQL passed")
        return 0
    print(f"STNL_EXTERNAL_SQL {code}: {MESSAGES[code]}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
