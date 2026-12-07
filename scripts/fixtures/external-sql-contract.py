import importlib.util
import os
from pathlib import Path
import tempfile
import sys
import types
from unittest.mock import Mock
spec=importlib.util.spec_from_file_location("external_check",sys.argv[1])
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
args=m.approved_arguments(["--host","127.0.0.1","--port","1433","--database","TestDB","--login","reader",
    "--expected-server","Fixture","--require-select","dbo.Sample","--check","test.sql"])
secret="fixture;Database=bad"
dsn=m.connection_string(args,secret)
assert "PWD={"+secret+"};" in dsn
assert "TrustServerCertificate=no;" in dsn
assert "ConnectRetryCount=0;" in dsn
assert "Server=tcp:127.0.0.1,1433;Database=TestDB;" in dsn

class DriverError(Exception): pass

def check(row=None,connect_error=None,assertion=(1,),expected=None,cleanup_error=False):
    driver=types.SimpleNamespace(Error=DriverError,connect=Mock())
    connection=driver.connect.return_value
    probe=Mock()
    probe.fetchone.side_effect=[row,None]
    probe.nextset.return_value=None
    body=Mock()
    body.fetchone.side_effect=[assertion,None]
    body.nextset.return_value=None
    connection.cursor.side_effect=[probe,body]
    if connect_error: driver.connect.side_effect=DriverError(*connect_error)
    if cleanup_error: connection.rollback.side_effect=DriverError("HY000", secret)
    try: m.verify(args,"SELECT 1",dsn,driver)
    except m.Failure as err: assert str(err)==expected,(str(err),expected)
    else: assert expected is None
    assert driver.pooling is False
    driver.connect.assert_called_once_with(dsn,autocommit=False,timeout=5)
    if not connect_error:
        probe.execute.assert_called_once_with(m.PROBE,"dbo.Sample","dbo.Sample")
        connection.rollback.assert_called_once()
        connection.close.assert_called_once()
    if expected in (None,"assertion-failed","cleanup-failed"):
        body.execute.assert_called_once_with("SELECT 1")
    else:
        body.execute.assert_not_called()

good=("Fixture","TestDB","reader",1,1)
check(good)
check(good,assertion=(0,),expected="assertion-failed")
check(good,cleanup_error=True,expected="cleanup-failed")
check(("Different","TestDB","reader",1,1),expected="wrong-target")
check(("Fixture","Different","reader",1,1),expected="wrong-target")
check(("Fixture","TestDB","different",1,1),expected="wrong-target")
check(("Fixture","TestDB","reader",1,0),expected="permission-denied")
check(connect_error=("08001",secret),expected="endpoint-unreachable")
check(connect_error=("28000",secret),expected="permission-denied")
check(connect_error=("IM002",secret),expected="client-unavailable")

with tempfile.TemporaryDirectory() as folder:
    base=Path(folder)
    secure=base/"credential"
    secure.write_text(secret)
    secure.chmod(0o600)
    os.environ["STNL_EXTERNAL_SQL_SECRET_FILE"]=str(secure)
    assert m.read_secret()==secret
    for candidate in (base/"absent", base, base/"symlink"):
        if candidate.name=="symlink":
            candidate.symlink_to(secure)
        os.environ["STNL_EXTERNAL_SQL_SECRET_FILE"]=str(candidate)
        try:
            m.read_secret()
        except m.Failure as err:
            assert str(err)=="credential-inaccessible"
        else:
            raise AssertionError("unsafe credential file accepted")
    os.environ["STNL_EXTERNAL_SQL_SECRET_FILE"]=str(secure)
    secure.chmod(0o644)
    try:
        m.read_secret()
    except m.Failure as err:
        assert str(err)=="credential-inaccessible"
    else:
        raise AssertionError("broad credential permissions accepted")
