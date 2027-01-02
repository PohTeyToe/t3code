# On the lent Windows machine: server of this commit, and with #71347 merged, built the way releases are; then the made-up history.
npm i -g pnpm@12.26.0 > /dev/null 2>&1; export CI=true; git config user.name lab; git config user.email lab@example.com
git fetch -q --unshallow https://github.com/pingdotgg/t3code.git 2>/dev/null || true; git fetch -q https://github.com/pingdotgg/t3code.git pull/71347/head:p71347
pnpm --filter @t3tools/monorepo --filter t3... --filter @t3tools/scripts... install --frozen-lockfile --ignore-scripts --reporter=append-only 2>&1 | tail -2
pack() { (cd apps/server && ../../node_modules/.bin/vp pack > "../../.try/$1.log" 2>&1 || tail -20 "../../.try/$1.log"; mv dist "dist-$1"); }
pack main; M=$(git rev-parse HEAD); git checkout -q -B m71347; git merge -q --no-edit p71347 && pack 71347; echo "main $M p71347 $(git rev-parse p71347)"; ls -d apps/server/dist-*
node .try/faults.mjs; powershell -NoProfile -ExecutionPolicy Bypass -File .try/facts.ps1 || true
export REPO=$PWD BIN=$PWD/apps/server/dist-main/bin.mjs; mkdir -p /c/lab; node .try/lab.mjs setup C:/lab/h && node .try/lab.mjs threads C:/lab/h 6 2>&1 | tail -3
(PAD=30000 nohup node .try/lab.mjs grow C:/lab/h ${GB:-13} > /c/lab/grow.log 2>&1 &); echo ready
