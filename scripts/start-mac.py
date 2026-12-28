"""Local Riwaq launcher for an existing PostgreSQL installation. Never accepts API keys."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import urllib.parse

os.umask(0o077)
home = Path.home() / ".riwaq"
project = Path(__file__).resolve().parents[1]
base = "http://127.0.0.1:8788"
clean = {k: os.environ[k] for k in ("HOME", "LANG", "USER", "TMPDIR", "LOGNAME") if k in os.environ}
clean["PATH"] = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

def run(*args, **kwargs):
    return subprocess.run(args, env=clean, cwd=project, check=True, **kwargs)

def prepare():
    if sys.platform != "darwin" or sys.argv[1:]:
        sys.exit("Run the Riwaq Mac launcher with no arguments.")
    if not (project / "dist/index.html").is_file():
        sys.exit("Build the web app with npm run build first.")
    target = home / "bin"
    for directory in (home, target):
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink() or directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077:
            sys.exit("Riwaq's private directories must belong to you and have mode 0700.")
    swift = project / "server/keychain.swift"
    helper = target / "riwaq-keychain"
    if not helper.exists() or helper.stat().st_mtime < swift.stat().st_mtime:
        with tempfile.TemporaryDirectory(dir=target) as temp:
            ex = Path(temp) / "riwaq-keychain"
            run("/usr/bin/xcrun","swiftc","-O",str(swift),"-o",str(ex))
            ex.chmod(0o700)
            ex.replace(helper)
    for script in ("scripts/review-lesson.ts","scripts/import-reference.ts"):
        run("node","--import","tsx",script,"--check")
    if (home/"pg16/PG_VERSION").is_file():
        pg = next((p for p in ("/usr/local/opt/postgresql@16/bin/pg_ctl","/opt/homebrew/opt/postgresql@16/bin/pg_ctl") if Path(p).is_file()),None)
        if not pg:
            sys.exit("PostgreSQL 16 is required for the private cluster.")
        args = [pg,"-D",str(home/"pg16")]
        if subprocess.run(args+["status"],env=clean,stdout=subprocess.DEVNULL).returncode:
            run(*args,"-l",str(home/"postgres.log"),"-w","start")
        database = "postgresql://riwaq_app@localhost:55432/riwaq?host="+urllib.parse.quote(str(home/"socket"),safe="")
    else:
        database = os.getenv("DATABASE_URL")
        if not database:
            sys.exit("Set DATABASE_URL to a migrated local database before launching.")
    clean.update(RIWAQ_MAC_LOCAL="1", PORT="8788", PUBLIC_ORIGIN=base, DATABASE_URL=database)
    print("Open "+base+"/#live in your browser. Keep this window open.",flush=True)
    print("Use Settings → API keys to save credentials in macOS Keychain. Never paste keys into Terminal.",flush=True)
    print("Start reciting → Nabr → Immediate Standard Arabic voice corrections. Press Control-C to stop.",flush=True)
    os.chdir(project)
    os.execvpe("node",["node","--import","tsx","server/index.ts"], clean)

if __name__ == "__main__":
    try:
        prepare()
    except (OSError,subprocess.CalledProcessError):
        sys.exit("Riwaq could not start. Check local tools, Keychain helper, and database access.")
