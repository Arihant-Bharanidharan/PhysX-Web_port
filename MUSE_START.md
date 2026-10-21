# Muse Spark starting point

You are in `/mnt/d/physx-web`. Read [HANDOFF.md](HANDOFF.md) completely before changing code.

```bash
cd /mnt/d/physx-web
git status --short
git diff --stat
./scripts/test-m0.sh
```

Then inspect:

```bash
sed -n '1,240p' bindings/c/pxw_api.h
sed -n '1,280p' bindings/c/pxw_api.cpp
cat ROADMAP.md
```

If the script passes, manually serve and inspect the browser demo:

```bash
python3 -m http.server 8088
# Open http://127.0.0.1:8088/examples/falling-box/
```

Do not begin M1 until M0 is passing. Begin at M1.1 only after understanding the M1.0 trace/reproducibility gap described in `HANDOFF.md`. Real PhysX only; preserve the narrow upstream portability patches.
