#!/usr/bin/env bash
# Uses existing verified runtimes; never downloads, installs, or contacts a provider.
set -euo pipefail
: "${TRACKING_PG_BIN:?Set existing PostgreSQL 17.6 bin directory}"
: "${TRACKING_NODE:?Set existing Node 22 executable}"
: "${TRACKING_PG_MODULES:?Set existing locked atomic-usage node_modules directory}"
: "${TRACKING_POSTGREST_BIN:?Set verified PostgREST 14.5 executable}"
: "${TRACKING_EVIDENCE_DIR:?Set absolute writable evidence directory}"
[[ "$TRACKING_EVIDENCE_DIR" == /* ]]
TRACKING_TEST_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
mkdir -p -- "$TRACKING_EVIDENCE_DIR"
TRACKING_EXPECTED_SHA=39ce04b0597c6b3c3eb4c5f34fe6ab590a2d0172616eeaccf1e4c659b822295a
TRACKING_ACTUAL_SHA=$(sha256sum -- "$TRACKING_POSTGREST_BIN")
[[ "${TRACKING_ACTUAL_SHA%% *}" == "$TRACKING_EXPECTED_SHA" ]] || { echo 'Unexpected PostgREST binary SHA-256' >&2; exit 1; }
TRACKING_DATA=$(mktemp -d /tmp/runvara-tracking-pg.XXXXXX)
TRACKING_PORT=unselected
TRACKING_CHILD=
cleanup() {
  local result=$?
  trap - EXIT
  if [[ -n "$TRACKING_CHILD" ]] && kill -0 "$TRACKING_CHILD" 2>/dev/null; then
    kill -TERM "$TRACKING_CHILD" 2>/dev/null || true
    wait "$TRACKING_CHILD" || true
  fi
  if env -i PATH=/usr/bin:/bin "$TRACKING_PG_BIN/pg_ctl" -D "$TRACKING_DATA" status >/dev/null 2>&1; then
    env -i PATH=/usr/bin:/bin "$TRACKING_PG_BIN/pg_ctl" -D "$TRACKING_DATA" -m fast -w -t 15 stop >> "$TRACKING_EVIDENCE_DIR/cleanup.log" 2>&1 || result=99
  fi
  if env -i PATH=/usr/bin:/bin "$TRACKING_PG_BIN/pg_ctl" -D "$TRACKING_DATA" status >/dev/null 2>&1; then
    echo 'ERROR: disposable cluster remains running; retaining data for safe cleanup' >> "$TRACKING_EVIDENCE_DIR/cleanup.log"
    exit 99
  fi
  cp "$TRACKING_DATA/server.log" "$TRACKING_EVIDENCE_DIR/postgres-server.log" 2>/dev/null || true
  if [[ "$TRACKING_PORT" != unselected ]]; then
    env -i PATH=/usr/bin:/bin TRACKING_PORT="$TRACKING_PORT" "$TRACKING_NODE" --input-type=module >> "$TRACKING_EVIDENCE_DIR/cleanup.log" <<'JS' || result=99
import net from 'node:net';
const socket=net.connect({host:'127.0.0.1',port:Number(process.env.TRACKING_PORT)});
socket.setTimeout(1000);
socket.once('connect',()=>{socket.destroy();console.error('ERROR: PostgreSQL TCP socket remains open');process.exitCode=99;});
socket.once('timeout',()=>{socket.destroy();console.error('ERROR: PostgreSQL socket cleanup unverified');process.exitCode=99;});
socket.once('error',error=>{if(error.code!=='ECONNREFUSED'){console.error(error.code);process.exitCode=99;}else console.log('Verified disposable PostgreSQL TCP socket closed');});
JS
  fi
  if [[ "$result" == 99 ]]; then
    echo 'ERROR: cleanup gate failed; retaining disposable data for review' >> "$TRACKING_EVIDENCE_DIR/cleanup.log"
    exit 99
  fi
  echo "Verified stopped disposable cluster $TRACKING_DATA at 127.0.0.1:$TRACKING_PORT" >> "$TRACKING_EVIDENCE_DIR/cleanup.log"
  [[ "$TRACKING_DATA" == /tmp/runvara-tracking-pg.* ]]
  rm -rf -- "$TRACKING_DATA"
  test ! -e "$TRACKING_DATA" || result=99
  echo 'Verified temporary cluster data removed' >> "$TRACKING_EVIDENCE_DIR/cleanup.log"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
TRACKING_PORT=$(env -i PATH=/usr/bin:/bin "$TRACKING_NODE" --input-type=module -e "import net from 'node:net';const server=net.createServer();server.listen(0,'127.0.0.1',()=>{console.log(server.address().port);server.close();});")
env -i PATH=/usr/bin:/bin "$TRACKING_NODE" --version > "$TRACKING_EVIDENCE_DIR/node-version.txt"
env -i PATH=/usr/bin:/bin "$TRACKING_PG_BIN/postgres" --version > "$TRACKING_EVIDENCE_DIR/postgres-version.txt"
env -i PATH=/usr/bin:/bin "$TRACKING_POSTGREST_BIN" --version > "$TRACKING_EVIDENCE_DIR/postgrest-version.txt"
[[ "$(cat "$TRACKING_EVIDENCE_DIR/node-version.txt")" == v22.* ]]
[[ "$(cat "$TRACKING_EVIDENCE_DIR/postgres-version.txt")" == 'postgres (PostgreSQL) 17.6' ]]
[[ "$(cat "$TRACKING_EVIDENCE_DIR/postgrest-version.txt")" == 'PostgREST 14.5' ]]
env -i PATH=/usr/bin:/bin "$TRACKING_PG_BIN/initdb" -D "$TRACKING_DATA" -U postgres -A trust --encoding=UTF8 --locale=C > "$TRACKING_EVIDENCE_DIR/initdb.log"
env -i PATH=/usr/bin:/bin "$TRACKING_PG_BIN/pg_ctl" -D "$TRACKING_DATA" -l "$TRACKING_DATA/server.log" -o "-h 127.0.0.1 -p $TRACKING_PORT -c unix_socket_directories='' -c max_connections=16 -c shared_buffers=16MB -c work_mem=1MB -c maintenance_work_mem=16MB -c max_worker_processes=2 -c max_parallel_workers=0 -c autovacuum=off -c statement_timeout=20000 -c log_min_error_statement=panic -c temp_file_limit=16384 -c max_wal_size=64MB -c min_wal_size=32MB" -w -t 15 start > "$TRACKING_EVIDENCE_DIR/startup.log"
env -i PATH=/usr/bin:/bin NODE_PATH="$TRACKING_PG_MODULES" TRACKING_PORT="$TRACKING_PORT" "$TRACKING_NODE" --input-type=module > "$TRACKING_EVIDENCE_DIR/cluster.json" <<'JS'
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {Client}=createRequire(`${process.cwd()}/package.json`)('pg');
const client=new Client({host:'127.0.0.1',port:Number(process.env.TRACKING_PORT),user:'postgres',database:'postgres',ssl:false,connectionTimeoutMillis:5000});
try {
  await client.connect();
  const info=(await client.query("SELECT current_database() db,current_user role,current_setting('listen_addresses') listen,current_setting('server_version_num')::int version")).rows[0];
  assert.deepEqual(info,{db:'postgres',role:'postgres',listen:'127.0.0.1',version:170006});
  assert.equal(client.connection.stream.remoteAddress,'127.0.0.1');
  assert.deepEqual((await client.query("SELECT datname FROM pg_database WHERE datname NOT IN ('postgres','template0','template1')")).rows,[]);
  await client.query('CREATE DATABASE runvara_tracking_test');
  console.log(JSON.stringify({...info,port:Number(process.env.TRACKING_PORT),syntheticLocalOnly:true}));
} finally {await client.end();}
JS
env -i PATH="$(dirname -- "$TRACKING_NODE"):/usr/bin:/bin" NODE_PATH="$TRACKING_PG_MODULES" \
  TRACKING_ALLOW_DISPOSABLE_TEST_DB=1 TRACKING_TEST_DATABASE_URL="postgres://postgres@127.0.0.1:$TRACKING_PORT/runvara_tracking_test" \
  TRACKING_POSTGREST_BIN="$TRACKING_POSTGREST_BIN" TRACKING_EVIDENCE_DIR="$TRACKING_EVIDENCE_DIR" \
  "$TRACKING_NODE" "$TRACKING_TEST_DIR/parcel2go-tracking-postgrest.mjs" \
  > "$TRACKING_EVIDENCE_DIR/parcel2go-tracking-postgrest.tap" 2> "$TRACKING_EVIDENCE_DIR/parcel2go-tracking-postgrest.stderr.log" &
TRACKING_CHILD=$!
wait "$TRACKING_CHILD"
TRACKING_CHILD=
