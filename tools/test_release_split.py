#!/usr/bin/env python3
"""Testes leves (sem TV/rede) do split GhostLock v1 legacy 15.0.4 x v2 15.3.4
nos seletores de alvo runtime (tools/root_persist.sh e tools/root_persist_tv.sh).

Rode: python3 tools/test_release_split.py
Requer apenas stdlib + bash/sh/unzip/md5sum (Linux).
"""
import json
import os
import shutil
import subprocess
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZIP = os.path.join(ROOT, "apps", "miragem-roku", "dist", "miragem-roku.zip")
V2_KEYS = ("ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops")


def env_lines(path):
    out = {}
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            out[k] = v
    return out


def run_pc_bundle(td, name, tv_kernel, tv_build, extra_env=None):
    wrapper = os.path.join(ROOT, "tools", ".tmp_test_release_split_%d.sh" % os.getpid())
    open(wrapper, "w").write(
        "#!/usr/bin/env bash\nset -u\n"
        "cd %s\n"
        "source tools/root_persist.sh help >/dev/null 2>&1 || true\n"
        "ZIP=\"$MIRAGEM_APP_ZIP\"\n"
        "MIRAGEM_TV_KERNEL=\"$TEST_TV_KERNEL\"\n"
        "MIRAGEM_TV_BUILDINFO=\"$TEST_TV_BUILDINFO\"\n"
        "build_bundle \"$1\"\n" % json.dumps(ROOT))
    try:
        out = os.path.join(td, "pc-" + name)
        env = dict(os.environ, MIRAGEM_APP_ZIP=ZIP, TEST_TV_KERNEL=tv_kernel,
                   TEST_TV_BUILDINFO=tv_build)
        if extra_env:
            env.update(extra_env)
        r = subprocess.run(["bash", wrapper, out], env=env, capture_output=True, text=True)
        assert r.returncode == 0, (name, r.stdout, r.stderr)
        return out
    finally:
        if os.path.exists(wrapper):
            os.remove(wrapper)


def check_mode(out, tid, ver, mode, gx_md5):
    env = env_lines(os.path.join(out, "appx", "target.env"))
    assert env["id"] == tid, env.get("id")
    assert env["ghostlock_version"] == str(ver), env.get("ghostlock_version")
    assert env.get("model_ids") == "H536X,PTV24G5YR2CP", env.get("model_ids")
    assert env.get("model_numbers") == "H536X" and env.get("model_names") == "PTV24G5YR2CP"
    assert env.get("hw_models") == "H000X"
    assert "G000X" not in env.get("model_ids", "") and "E450AC58R" not in env.get("model_ids", "")
    if ver == 1:
        assert not any(k in env for k in V2_KEYS)
        assert "stamp_mode" not in env
    else:
        assert all(k in env for k in V2_KEYS)
        assert env.get("stamp_mode") == "v2", env.get("stamp_mode")
    assert open(os.path.join(out, "MODE"), encoding="utf-8").read().strip() == mode
    assert json.load(open(os.path.join(out, "appx", "target.json"), encoding="utf-8"))["id"] == tid
    import hashlib
    got = hashlib.md5(open(os.path.join(out, "appx", "gx_bind_soft"), "rb").read()).hexdigest()
    assert got == gx_md5, (got, gx_md5)


def test_pc_selector(td):
    legacy_gx = "99f5bbc5174afe917fd04425ad389003"
    v2_gx = hashlib_md5(os.path.join(ROOT, "apps", "miragem-roku", "bin", "gx_bind_soft"))
    # 15.0.4 -> legacy v1 (mesmo com override errado v2 na TV)
    wrong_v2 = os.path.join(ROOT, "apps", "miragem-roku", "bin", "target.env")
    out = run_pc_bundle(td, "legacy", "4.9.118", "G1G.04E05537A_@20251007",
                        {"MIRAGEM_TARGET_ENV_OVERRIDE": wrong_v2})
    check_mode(out, "h536x-15.0.4.5537", 1, "validated", legacy_gx)
    # 15.3.4 -> v2 experimental (mesmo com override errado v1 legacy)
    wrong_v1 = os.path.join(ROOT, "apps", "miragem-roku", "data", "targets", "h536x-15.0.4.5537.env")
    out2 = run_pc_bundle(td, "v2", "4.9.118", "DDG.34E02402A_@20260822",
                         {"MIRAGEM_TARGET_ENV_OVERRIDE": wrong_v1})
    check_mode(out2, "h536x-15.3.4.2402", 2, "experimental", v2_gx)
    # sem metadados da TV, o default/latest do ZIP (bin/target.env) = 15.3.4 v2
    out3 = run_pc_bundle(td, "default", "", "")
    check_mode(out3, "h536x-15.3.4.2402", 2, "experimental", v2_gx)
    env = env_lines(os.path.join(ROOT, "apps", "miragem-roku", "bin", "target.env"))
    assert env["id"] == "h536x-15.3.4.2402" and env["ghostlock_version"] == "2" and env["stamp_mode"] == "v2"
    # 3940X2/16.0.4 (sem CMA): seleciona data/targets proprio pelo kernel/build e stamp_mode=classic
    out4 = run_pc_bundle(td, "3940", "4.9.185-grsec", "E4H.04E00853A_@20261028_02:10",
                         {"MIRAGEM_TARGET_ENV_OVERRIDE": wrong_v1})
    env4 = env_lines(os.path.join(out4, "appx", "target.env"))
    assert env4["id"] == "3940x2-16.0.4.853" and env4["ghostlock_version"] == "2"
    assert env4["stamp_mode"] == "classic", env4.get("stamp_mode")
    assert env4["model_ids"] == "3940X2,3940BR2"
    assert env4["model_numbers"] == "3940BR2" and env4["model_names"] == "ROKU EXPRESS 4K"
    assert all(k in env4 for k in V2_KEYS)
    assert open(os.path.join(out4, "MODE"), encoding="utf-8").read().strip() == "experimental"
    assert json.load(open(os.path.join(out4, "appx", "target.json"), encoding="utf-8"))["id"] == "3940x2-16.0.4.853"
    assert hashlib_md5(os.path.join(out4, "appx", "gx_bind_soft")) == v2_gx


def hashlib_md5(path):
    import hashlib
    return hashlib.md5(open(path, "rb").read()).hexdigest()


def run_tv_stage(td, name, build_info, pkg):
    base = os.path.join(td, "base-" + name)
    initd = os.path.join(td, "initd")
    os.makedirs(initd, exist_ok=True)
    open(os.path.join(initd, "S20nvram_sharedobject"), "w").write(
        "#!/bin/sh\n# SharedObjectNumPages\nSharedObjectNumPages=/nvram/SharedObjectNumPages\nshared_object_alloc\n")
    bb = os.path.join(td, "busybox")
    open(bb, "w").write("#!/bin/sh\n[ \"$1\" = --list ] && { echo setsid; exit 0; }\nexec /bin/busybox \"$@\"\n")
    os.chmod(bb, 0o755)
    mounts = os.path.join(td, "mounts")
    open(mounts, "w").write("/dev/root /nvram yaffs2 rw 0 0\n")
    startapp = os.path.join(td, "start_app")
    open(startapp, "w").write("")
    hook = os.path.join(td, "hook-" + name)
    log = os.path.join(td, "log-" + name)
    build_path = os.path.join(td, "build-" + name)
    open(build_path, "w").write(build_info + "\n")
    env = dict(os.environ,
               MIRAGEM_RP_ACTION="stage", MIRAGEM_RP_BASE=base, MIRAGEM_RP_HOOK=hook,
               MIRAGEM_RP_INITD=initd, MIRAGEM_RP_S20=os.path.join(initd, "S20nvram_sharedobject"),
               MIRAGEM_RP_BUSYBOX=bb, MIRAGEM_RP_MOUNTS=mounts,
               MIRAGEM_RP_STARTAPP=startapp, MIRAGEM_RP_BUILDINFO=build_path,
               MIRAGEM_RP_KERNEL="4.9.118", MIRAGEM_RP_PKG=pkg, MIRAGEM_RP_LOG=log,
               MIRAGEM_RP_ALLOW_EXPERIMENTAL="1", MIRAGEM_RP_SU="/bin/su")
    r = subprocess.run(["sh", os.path.join(ROOT, "tools", "root_persist_tv.sh"), "stage"],
                       env=env, capture_output=True, text=True)
    assert r.returncode == 0, (name, r.stdout, r.stderr)
    status = json.loads(r.stdout)
    assert status["ok"] is True, status
    return base, status


def test_tv_selector(td):
    pkg = os.path.join(td, "pkg")
    os.makedirs(pkg, exist_ok=True)
    subprocess.run(["unzip", "-q", ZIP, "-d", pkg], check=True)
    base_leg, st_leg = run_tv_stage(td, "legacy", "G1G.04E05537A_@20251007", pkg)
    assert st_leg["state"] == "validated" and st_leg["target_id"] == "h536x-15.0.4.5537"
    env = env_lines(os.path.join(base_leg, "appx", "target.env"))
    assert env["id"] == "h536x-15.0.4.5537" and env["ghostlock_version"] == "1"
    assert env.get("model_ids") == "H536X,PTV24G5YR2CP"
    assert not any(k in env for k in V2_KEYS)
    assert open(os.path.join(base_leg, "MODE")).read().strip() == "validated"
    assert hashlib_md5(os.path.join(base_leg, "appx", "gx_bind_soft")) == "99f5bbc5174afe917fd04425ad389003"
    base_v2, st_v2 = run_tv_stage(td, "v2", "DDG.34E02402A_@20260822", pkg)
    assert st_v2["state"] == "experimental" and st_v2["target_id"] == "h536x-15.3.4.2402"
    env2 = env_lines(os.path.join(base_v2, "appx", "target.env"))
    assert env2["id"] == "h536x-15.3.4.2402" and env2["ghostlock_version"] == "2"
    assert all(k in env2 for k in V2_KEYS)
    assert open(os.path.join(base_v2, "MODE")).read().strip() == "experimental"
    assert hashlib_md5(os.path.join(base_v2, "appx", "gx_bind_soft")) == hashlib_md5(
        os.path.join(ROOT, "apps", "miragem-roku", "bin", "gx_bind_soft"))


def test_scripts_syntax():
    for f in ("root_persist.sh", "root_persist_tv.sh", "root_persist_boot.sh"):
        p = os.path.join(ROOT, "tools", f)
        r = subprocess.run(["sh" if f != "root_persist.sh" else "bash", "-n", p],
                           capture_output=True, text=True)
        assert r.returncode == 0, (f, r.stderr)


def main():
    assert os.path.isfile(ZIP), "rode tools/build_parsejson_app.py antes (%s)" % ZIP
    test_scripts_syntax()
    with tempfile.TemporaryDirectory() as td:
        test_pc_selector(td)
        test_tv_selector(td)
    print("OK: split v1/v2 (target_config + selecao PC/TV) passou")


if __name__ == "__main__":
    main()
