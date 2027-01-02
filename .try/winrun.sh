# winrun.sh a|b|c|d   waits for the history, then four rounds in changing order
export REPO=D:/a/t3code/t3code; until grep -q "copied threads" /c/lab/grow.log; do sleep 2; done; tail -1 /c/lab/grow.log
r() { node .try/rounds.mjs C:/lab/h $1 $2 $3 > /c/lab/$1.log 2>&1; mkdir -p $OUT/$1; cp /c/lab/$1.log $OUT/$1/; }
if [ $1 = a ]; then export BIN=$REPO/apps/server/dist-main/bin.mjs; r a1 N,M,S,B,X pulse; r a2 X,B,S,M,N steady; r a3 S,X,N,B,M pulse; r a4 M,N,B,X,S steady
elif [ $1 = c ]; then export BIN=$REPO/apps/server/dist-main/bin.mjs; r c1 M,X,S,N,B pulse; r c2 B,N,M,S,X steady; r c3 X,M,B,N,S pulse; r c4 N,S,B,X,M steady
elif [ $1 = d ]; then export BIN=$REPO/apps/server/dist-main/bin.mjs; r d1 S,B,X,N,M steady; r d2 B,M,N,X,S pulse; r d3 N,B,S,M,X steady; r d4 X,S,M,B,N pulse
else export BIN=$REPO/apps/server/dist-71347/bin.mjs; r b1 B,S,M,X,N steady; r b2 N,X,M,S,B pulse; r b3 S,N,X,B,M steady; r b4 M,B,N,X,S pulse; fi; echo finished > /c/lab/finished
