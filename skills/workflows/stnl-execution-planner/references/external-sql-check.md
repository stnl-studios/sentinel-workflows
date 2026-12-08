# File Purpose Header

```yaml
purpose: Define the optional check for one approved, already-provisioned SQL Server.
status: not_applicable
read_when: A reviewed verification recipe needs to check an existing SQL Server endpoint.
do_not_read_when: Verification does not depend on an external SQL Server.
contains: Endpoint and identity binding, TLS, least-privilege access, and secret-file handling.
owner: stnl-execution-planner
update_policy: Keep the guide aligned with the external SQL helper and verifier contract.
```

# Verify an already-provisioned SQL Server

This optional recipe targets one approved, already provisioned server from the
independent verifier. It needs network access to the reviewed endpoint, not a
Docker socket. Provision separately with explicit authorization. Do not probe
other endpoints, retry in a less restricted context or change network policy.

- Bind a direct TCP hostname or IPv4 address, explicit port, expected SQL
  Server instance name, database and SQL login in the reviewed Plan and Task.
  The operator provides the target. Do not use a listener, DSN, arbitrary
  connection string or TLS exception. The endpoint's certificate must match
  that name/address and be trusted by the verifier.
- The optional [v1 SQL helper](https://github.com/stnl-studios/sentinel-workflows/blob/main/tools/external-sql/v1/external-sql-check.py)
  is a standalone operator tool, not installed with the skill. Obtain it
  from the matching Sentinel repository checkout or the linked source, and
  review it before copying it into the workspace. Verify the copied file's
  SHA-256 (for example, with `shasum -a 256`):

  `f6dcf1be17856643e56fde6f2d7a115342c075ffe5fdae3a069be8a83e52e1c3`

  Do not use a copy that does not match. Do not download or execute the helper
  automatically. Bind the reviewed copy and the assertion file as typed inputs
  in both Plan and Task. Use approved
  Python with pyodbc and Microsoft ODBC Driver 18 already present. Inject
  only the absolute path of a verifier-owned private file as
  STNL_EXTERNAL_SQL_SECRET_FILE; don't export the password in the shared recipe
  environment. The approved secret provider writes the raw UTF-8 secret (no
  line ending) to a fresh regular file with mode 0600 or 0400 outside the
  workspace, in a verifier-only directory. It removes the file after the
  authorized attempt; do not rotate it in place or reuse its path for a new
  attempt. Do not put the value in Plan, Task, command arguments, transcript or
  report. This prevents accidental leaks via environment dumps, but does not
  isolate other commands running as the same verifier identity: use only
  approved, trusted check commands. This profile rejects a closing brace or
  control characters in passwords. Disable driver tracing.
- Use a least-privileged login. Review a single UTF-8 T-SQL batch limited to
  assertions in the approved database. It must return exactly one integer
  row with value 1. No provisioning, explicit commits, database switching,
  cross-database calls or external calls. The helper is not a T-SQL sandbox:
  enforce the allowed access through SQL permissions. Use --require-select
  to prove SELECT access to a named schema.object when the check requires it.

Example check (adapt the typed paths and approved names):

~~~json
{"id":"verification-01","executable":{"literal":"python3"},"args":[{"literal":"-I"},{"literal":"-B"},{"file":{"kind":"input","path":"../../../../verification/external-sql-check.py"}},{"literal":"--host"},{"literal":"verify-db.example.invalid"},{"literal":"--port"},{"literal":"1433"},{"literal":"--database"},{"literal":"DisposableFixture"},{"literal":"--login"},{"literal":"fixture_verifier"},{"literal":"--expected-server"},{"literal":"VERIFYDB"},{"literal":"--require-select"},{"literal":"dbo.FixtureItems"},{"literal":"--check"},{"file":{"kind":"input","path":"../../../../verification/assert-import.sql"}}],"inputs":[]}
~~~

The read-only readiness probe and assertion are one check on the same
authenticated SQL session. A failed prerequisite cannot launch the assertion,
including during Final QA, which may select that individual check. The helper
uses a five-second login timeout and five-second probe timeout within the
existing outer recipe timeout. It rolls back and closes the session; restrictive
credentials still matter and interruption can prevent cleanup confirmation.

Diagnostics distinguish endpoint/TLS failure, missing permission, wrong target
and missing client. Unknown errors remain unclassified rather than reporting
success or exposing raw driver output. Unrelated recipes and the separate
optional Docker SQL integration gate are unchanged.
