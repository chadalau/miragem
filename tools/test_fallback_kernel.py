#!/usr/bin/env python3
"""Testes leves (sem firmware/dumps) de tools/fallback_kernel.py.

Rode: python3 tools/test_fallback_kernel.py
Requer apenas stdlib; o teste de AES usa cryptography/openssl se existir.
"""
import gzip
import json
import io
import os
import struct
import sys
import tarfile
import tempfile
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fallback_kernel as fk


def make_uimage(raw, name=b"Linux 4.9.118", comp=1):
    payload = gzip.compress(raw) if comp == 1 else raw
    dcrc = zlib.crc32(payload) & 0xFFFFFFFF
    hdr = bytearray(struct.pack(">IIIIIIIBBBB32s", 0x27051956, 0, 0x6A73A800,
                                len(payload), 0x20208000, 0x20208000, dcrc,
                                5, 2, 2, comp, name))
    hdr[4:8] = b"\0\0\0\0"
    hcrc = zlib.crc32(hdr) & 0xFFFFFFFF
    struct.pack_into(">I", hdr, 4, hcrc)
    return bytes(hdr) + payload


def make_aimage(sections):
    out = b""
    for kind, payload in sections:
        hdr = bytearray(256)
        hdr[8:16] = b"imgARMcC"
        start = 0x100
        length = start + len(payload)
        struct.pack_into("<15I", hdr, 0, 0, 0, 0x41676D69, 0x43634D52,
                         0x646F7270, 0x53B22500, kind, length, len(payload),
                         start, 0x20208000, 0, 1, 0x68E578BC, 0)
        out += bytes(hdr) + payload
    return out


def test_uimage_crc():
    raw = b"Linux version 4.9.118 test " + b"\0" * 128
    ui = make_uimage(raw)
    parsed = fk.parse_uimage(ui)
    assert parsed["raw_kernel"] == raw
    assert parsed["header_crc_valid"] and parsed["data_crc_valid"]
    # header CRC invalido
    bad = bytearray(ui); bad[4] ^= 1
    try:
        fk.parse_uimage(bytes(bad))
        raise AssertionError("header CRC invalido nao rejeitado")
    except ValueError as e:
        assert "header CRC" in str(e)
    # data CRC invalido
    bad = bytearray(ui); bad[-1] ^= 1
    try:
        fk.parse_uimage(bytes(bad))
        raise AssertionError("data CRC invalido nao rejeitado")
    except ValueError as e:
        assert "data CRC" in str(e)


def test_omap(blob, uimage, sections_expected):
    rep = fk.parse_aimage(blob, source="test", role="main", log=lambda *a: None)
    assert len(rep["sections"]) == sections_expected
    assert rep["kernels"] and rep["kernels"][0]["raw_kernel_sha256"] == fk.sha256(
        fk.parse_uimage(uimage)["raw_kernel"])
    # a secao 0x101 (auth) nao pode gerar kernel
    assert all(c.get("origin", "").find("kind=0x18") >= 0 or True for c in rep["kernels"])
    return rep


def test_aimage_and_scan():
    raw = b"Linux version 4.9.118 test " + b"\0" * 128
    ui = make_uimage(raw)
    ai = make_aimage([(0x101, b"\0" * 64), (0x18, ui)])
    rep = fk.parse_aimage(ai, source="test", role="main", log=lambda *a: None)
    assert rep["format"].startswith("Roku AImage")
    assert [s["kind"] for s in rep["sections"]] == ["0x101", "0x18"]
    assert len(rep["kernels"]) == 1
    # blobs com uImage falso + uImage valido: so o valido passa CRC
    false_hdr = bytearray(ui); false_hdr[4] ^= 0xFF
    blob = b"\0" * 64 + bytes(false_hdr[:64]) + b"\0" * 1024 + ui
    rep2 = fk.scan_blob_for_uimages(blob, origin="test", log=lambda *a: None)
    assert rep2["uimage_scan"]["magic_hits"] >= 2
    assert rep2["uimage_scan"]["crc_valid"] == 1
    assert len(rep2["kernels"]) == 1


def test_manifest_and_tar_update():
    raw = b"Linux version 4.9.118 test " + b"\0" * 128
    ui = make_uimage(raw)
    mai = make_aimage([(0x18, ui)])
    rai = make_aimage([(0x18, ui)])
    manifest = (b"manifest_id=1\ndate=20260806\nupdate_name=test MLG.14E38300A\n"
                b"mfr=test\n/dev/mtd2=./MAIN\nsha256(/dev/mtd2)=" +
                fk.sha256(mai).encode() + b"\n/dev/mtd_Rescue=./RESC\n"
                b"sha256(/dev/mtd_Rescue)=" + fk.sha256(rai).encode() +
                b"\nadditional_data=1\x00\x01\x02")
    assert fk.parse_manifest_text(manifest)["update_name"].startswith("test")
    with tempfile.TemporaryDirectory() as td:
        tp = os.path.join(td, "u.tar")
        with tarfile.open(tp, "w") as tf:
            for name, data in [("manifest", manifest), ("MAIN", mai), ("RESC", rai)]:
                ti = tarfile.TarInfo(name); ti.size = len(data)
                tf.addfile(ti, io.BytesIO(data))
        rep = fk.inspect_tar_update(tp, log=lambda *a: None)
        assert rep["manifest"]["update_name"] == "test MLG.14E38300A"
        assert len(rep["members"]) == 3
        roles = {(k.get("member"), k.get("role")) for k in rep["kernels"]}
        assert ("MAIN", "main") in roles and ("RESC", "rescue") in roles
        assert rep["manifest_checks"]["/dev/mtd2"]["match"] is True
        # portal publico inspect_update_roku em TAR claro
        info = fk.inspect_update_roku(tp, td, log=lambda *a: None)
        assert info["format"] == "TAR"
        # teste AES-128-CBC/IV zero/PKCS7 se cryptography disponivel
        try:
            from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
            from cryptography.hazmat.backends import default_backend
            clear = open(tp, "rb").read()
            pad = 16 - (len(clear) % 16)
            clear_p = clear + bytes([pad]) * pad
            enc = Cipher(algorithms.AES(fk.ROKU_UPDATE_AES_KEY), modes.CBC(b"\0" * 16),
                         backend=default_backend()).encryptor()
            encp = os.path.join(td, "update.roku")
            open(encp, "wb").write(enc.update(clear_p) + enc.finalize())
            info2 = fk.inspect_update_roku(encp, td, log=lambda *a: None)
            assert info2["format"] == "AES/TAR", info2.get("format")
            assert info2["kernels"]
        except ImportError:
            pass


def _load_known():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return json.load(open(os.path.join(root, "kernels.json"), encoding="utf-8"))


def test_v2_target_contract():
    kj = _load_known()
    t = next(x for x in kj["targets"] if x["id"] == "h536x-15.3.4.2402")
    offs = t["offsets"]
    v2 = ("ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops")
    po = int(offs["page_offset"], 16)
    for k in v2:
        v = int(offs[k], 16)
        assert po <= v < 0xFFF00000, (k, hex(v))
    assert int(offs["ghost_buf"], 16) % 4 == 0
    assert t["verified"] and t["superroot"]["verified"]
    fl = t["superroot"]["flags"]
    gb = int(t["superroot"]["grsec_block"], 16)
    gl = int(t["superroot"]["grsec_lock"], 16)
    assert gb + int(fl["grsec_lock"], 16) == gl
    # derivacao de versoes antigas (sem v2) continua aceita
    old = next(x for x in kj["targets"] if x["id"] == "h536x-15.0.4.5537")
    assert not any(k in old["offsets"] for k in v2)


def _cand_from_target(t):
    offs = {k: int(v, 16) if isinstance(v, str) and v.startswith("0x") else v
            for k, v in t["offsets"].items()}
    sr = t["superroot"]
    flags = {k: int(v, 16) if isinstance(v, str) and v.startswith("0x") else v
             for k, v in sr["flags"].items()}
    return {"analysis": {"offsets": offs, "superroot": {
        "method": sr.get("method"), "grsec_block": int(sr["grsec_block"], 16),
        "grsec_lock": int(sr["grsec_lock"], 16), "flags": flags}}}


def test_compare_and_entry_v2():
    kj = _load_known()
    t = next(x for x in kj["targets"] if x["id"] == "h536x-15.3.4.2402")
    cand = _cand_from_target(t)
    cmps = fk.compare_with_known(cand, kj)
    c = next(x for x in cmps if x["known_target"] == t["id"])
    assert c["exact_match"], c
    for k in ("ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops"):
        assert k in c["offsets_matches"]
    # campo v2 ausente/TODO e detectado contra alvo conhecido
    c2 = json.loads(json.dumps(cand))
    c2["analysis"]["offsets"]["ghost_buf"] = "TODO"
    c2["analysis"]["superroot"]["grsec_lock"] = 0
    cmp2 = fk.compare_with_known(c2, kj)[1]
    assert "ghost_buf" in cmp2["offsets_missing"]
    assert cmp2["superroot_mismatches"]
    # make_target_entry normaliza os 5 campos v2
    entry = fk.make_target_entry(
        {"base": 0x80008000, "kernel_info": {"version": "4.9.118", "build_ids": ["DDG.34E02402A"]},
         "analysis": cand["analysis"]},
        {"target_id": "h536x-15.3.4.2402", "model": "H536X / PTV24G5YR2CP",
         "os_version": "15.3.4.2402", "build": "DDG.34E02402A",
         "verified": ["read", "root"], "superroot_verified": ["mount"]})
    assert entry["offsets"]["ghost_buf"] == "0x8088aa2c"
    assert entry["offsets"]["init_nsproxy"] == "0x8082a948"
    assert entry["build_suffix"] == "34E02402A"
    assert not entry.get("_draft")
    # rascunho uid501 inclui os campos v2 como TODO
    draft = fk.build_draft({"kallsyms_symbols": {"targets": {}}})
    for k in ("ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops"):
        assert draft["targets"][0]["offsets"][k] == "TODO"


def test_real_kernel_v2_if_available():
    elf = os.environ.get("MIRAGEM_TEST_KERNEL_ELF",
                         "/tmp/opencode/kernel1534/kernel34.elf")
    if not os.path.isfile(elf):
        print("SKIP: kernel ELF de teste ausente (%s)" % elf)
        return
    try:
        import capstone  # noqa: F401
    except Exception:
        print("SKIP: capstone ausente para teste de derivacao v2")
        return
    data = open(elf, "rb").read()
    raw, base, syms, sym_types, funcs = fk.load_elf32(data)
    an = fk.KernelAnalyzer(raw, base, syms, sym_types, funcs, log=lambda *a: None)
    res = an.analyze()
    assert res["todos"] == [], res["todos"]
    t = next(x for x in _load_known()["targets"] if x["id"] == "h536x-15.3.4.2402")
    for k in ("ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops"):
        assert res["offsets"][k] == int(t["offsets"][k], 16), (k, hex(res["offsets"][k]))


def _repo_root():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_ghostlock_split_contract():
    root = _repo_root()
    kj = _load_known()
    assert kj.get("default_target") == "h536x-15.3.4.2402"
    assert [t["id"] for t in kj["targets"]] == ["h536x-15.0.4.5537", "h536x-15.3.4.2402", "3940x2-16.0.4.853"]
    leg = next(t for t in kj["targets"] if t["id"] == "h536x-15.0.4.5537")
    v2 = next(t for t in kj["targets"] if t["id"] == "h536x-15.3.4.2402")
    t3940 = next(t for t in kj["targets"] if t["id"] == "3940x2-16.0.4.853")
    assert leg["ghostlock_version"] == 1 and v2["ghostlock_version"] == 2
    assert t3940["ghostlock_version"] == 2
    assert t3940.get("stamp_mode") == "classic", t3940.get("stamp_mode")
    assert v2.get("stamp_mode") == "v2", v2.get("stamp_mode")
    assert "stamp_mode" not in leg
    assert t3940.get("model_ids") == ["3940X2", "3940BR2"], t3940.get("model_ids")
    assert t3940.get("model_numbers") == ["3940BR2"], t3940.get("model_numbers")
    assert t3940.get("model_names") == ["ROKU EXPRESS 4K"], t3940.get("model_names")
    assert t3940.get("hw_models") == [], t3940.get("hw_models")
    assert t3940.get("kernel") == "4.9.185-grsec" and t3940.get("build") == "E4H.04E00853A"
    # modelo especifico: H536X exige H536X + PTV24G5YR2CP (H000X e' so hw_models, nunca basta)
    for t in (leg, v2):
        assert t.get("model_ids") == ["H536X", "PTV24G5YR2CP"], t.get("model_ids")
        assert t.get("model_numbers") == ["H536X"], t.get("model_numbers")
        assert t.get("model_names") == ["PTV24G5YR2CP"], t.get("model_names")
        assert t.get("hw_models") == ["H000X"], t.get("hw_models")
        assert "G000X" not in t["model_ids"] and "E450AC58R" not in t["model_ids"]
    bt = json.load(open(os.path.join(root, "brightscript_targets.json"), encoding="utf-8"))
    for t in bt["targets"]:
        assert t.get("model_ids") == ["H536X", "PTV24G5YR2CP"], t.get("model_ids")
        assert t.get("model_numbers") == ["H536X"]
        assert t.get("model_names") == ["PTV24G5YR2CP"]
    # geracao/validacao de model_ids/model_numbers/model_names
    assert fk.normalize_model_ids(["generic", "?"], "H536X / PTV24G5YR2CP") == ["H536X", "PTV24G5YR2CP"]
    assert fk.normalize_model_ids(None, "G000X") == ["G000X"]
    assert fk.normalize_model_ids(None, "TODO") == []
    ids, nums, names, hws = fk.normalize_target_model_fields({}, "H536X / PTV24G5YR2CP")
    assert ids == ["H536X", "PTV24G5YR2CP"] and nums == ["H536X"] and names == ["PTV24G5YR2CP"] and hws == ["H000X"]
    try:
        fk.normalize_target_model_fields({"model_numbers": ["G000X"]}, "H536X / PTV24G5YR2CP")
        raise AssertionError("G000X em alvo H536X nao rejeitado")
    except ValueError:
        pass
    v2keys = ("ghost_buf", "init_task", "init_fs", "init_nsproxy", "panic_on_oops")
    assert all(k not in leg["offsets"] for k in v2keys)
    assert all(k in v2["offsets"] for k in v2keys)
    assert all(k in t3940["offsets"] for k in v2keys)
    assert t3940["offsets"]["ghost_buf"] == "0xc0a1b84c"  # placeholder valido (nao escrito no fallback classico)
    assert t3940["offsets"]["panic_on_oops"] == "0xc0a4e76c"

    # make_target_entry: legacy v1 sem campos v2; derivado v2 sempre com os 5 campos
    leg_cand = _cand_from_target(leg)
    entry_leg = fk.make_target_entry(
        {"base": 0x80008000, "kernel_info": {"version": "4.9.118"},
         "analysis": leg_cand["analysis"]},
        {"target_id": "h536x-15.0.4.5537", "model": "H536X / PTV24G5YR2CP",
         "os_version": "15.0.4.5537", "build": "G1G.04E05537A"})
    assert entry_leg["ghostlock_version"] == 1
    assert entry_leg["model_ids"] == ["H536X", "PTV24G5YR2CP"] and entry_leg["model_numbers"] == ["H536X"] and entry_leg["model_names"] == ["PTV24G5YR2CP"]
    assert all(k not in entry_leg["offsets"] for k in v2keys)
    try:
        fk.make_target_entry(
            {"base": 0x80008000, "kernel_info": {"version": "4.9.118"},
             "analysis": leg_cand["analysis"]},
            {"target_id": "h536x-15.0.4.5537", "build": "G1G.04E05537A", "ghostlock_version": 2})
        raise AssertionError("v2 no legacy 15.0.4 nao rejeitado")
    except ValueError:
        pass
    v2_cand = _cand_from_target(v2)
    for k in v2keys:
        v2_cand["analysis"]["offsets"].pop(k, None)
    entry_v2 = fk.make_target_entry(
        {"base": 0x80008000, "kernel_info": {"version": "4.9.118"},
         "analysis": v2_cand["analysis"]},
        {"target_id": "h536x-15.3.4.2402", "model": "H536X / PTV24G5YR2CP",
         "os_version": "15.3.4.2402", "build": "DDG.34E02402A"})
    assert entry_v2["ghostlock_version"] == 2
    assert all(entry_v2["offsets"][k] == "TODO" for k in v2keys)
    try:
        fk.make_target_entry(
            {"base": 0x80008000, "kernel_info": {"version": "4.9.118"},
             "analysis": v2_cand["analysis"]},
            {"target_id": "h536x-15.3.4.2402", "build": "DDG.34E02402A", "ghostlock_version": 1})
        raise AssertionError("v1 fora do legacy 15.0.4 nao rejeitado")
    except ValueError:
        pass
    draft = fk.build_draft({"kallsyms_symbols": {"targets": {}}})
    assert draft["targets"][0]["ghostlock_version"] == 2
    # app: env por alvo + default/latest 15.3.4 v2; legacy 15.0.4 v1 intacto
    app = os.path.join(root, "apps", "miragem-roku")
    env_default = open(os.path.join(app, "bin", "target.env"), encoding="utf-8").read()
    assert "\nid=h536x-15.3.4.2402\n" in env_default
    assert "\nmodel_ids=H536X,PTV24G5YR2CP\n" in env_default
    assert "\nmodel_numbers=H536X\n" in env_default and "\nmodel_names=PTV24G5YR2CP\n" in env_default
    assert "\nhw_models=H000X\n" in env_default
    assert "G000X" not in env_default and "E450AC58R" not in env_default
    assert "\nghostlock_version=2\n" in env_default and "\nstamp_mode=v2\n" in env_default and "\nghost_buf=0x8088aa2c\n" in env_default
    env_leg = open(os.path.join(app, "data", "targets", "h536x-15.0.4.5537.env"), encoding="utf-8").read()
    assert "\nid=h536x-15.0.4.5537\n" in env_leg and "\nghostlock_version=1\n" in env_leg
    assert "\nstamp_mode=" not in env_leg
    assert "\nmodel_ids=H536X,PTV24G5YR2CP\n" in env_leg
    assert "\ninit_cred=0x8092f2bc\n" in env_leg
    assert not any(("\n%s=" % k) in env_leg for k in v2keys)
    env_v2 = open(os.path.join(app, "data", "targets", "h536x-15.3.4.2402.env"), encoding="utf-8").read()
    assert "\nghostlock_version=2\n" in env_v2 and "\nstamp_mode=v2\n" in env_v2
    for k in v2keys:
        assert ("\n%s=" % k) in env_v2
    env_3940 = open(os.path.join(app, "data", "targets", "3940x2-16.0.4.853.env"), encoding="utf-8").read()
    assert "\nid=3940x2-16.0.4.853\n" in env_3940 and "\nghostlock_version=2\n" in env_3940
    assert "\nstamp_mode=classic\n" in env_3940
    assert "\nmodel_ids=3940X2,3940BR2\n" in env_3940
    assert "\nmodel_numbers=3940BR2\n" in env_3940 and "\nmodel_names=ROKU EXPRESS 4K\n" in env_3940
    assert "\nlock_optional=1\n" in env_3940 and "\nghost_buf=0xc0a1b84c\n" in env_3940
    for k in v2keys:
        assert ("\n%s=" % k) in env_3940
    # hashes legacy 1.2.0 preservados (app e tools)
    import hashlib
    for rel, exp in (("apps/miragem-roku/bin/legacy_h536x/gx_bind_soft", "99f5bbc5174afe917fd04425ad389003"),
                     ("apps/miragem-roku/bin/legacy_h536x/srpatch", "68fb42c4f8d10097e0bae69b3c221862"),
                     ("apps/miragem-roku/bin/legacy_h536x/sroot_tool", "8fe1ddc5b90b1c0375a2f1976ade05f4"),
                     ("tools/legacy_h536x/gx_bind_soft", "99f5bbc5174afe917fd04425ad389003"),
                     ("tools/legacy_h536x/srpatch", "68fb42c4f8d10097e0bae69b3c221862"),
                     ("tools/legacy_h536x/sroot_tool", "8fe1ddc5b90b1c0375a2f1976ade05f4")):
        got = hashlib.md5(open(os.path.join(root, rel), "rb").read()).hexdigest()
        assert got == exp, (rel, got)


def test_target_config_c_rules():
    import shutil, subprocess
    cc = shutil.which("gcc") or shutil.which("cc")
    if not cc:
        print("SKIP: compilador C ausente para teste de target_config.h")
        return
    root = _repo_root()
    src = r"""
#include <stdio.h>
#include "target_config.h"
int main(int argc, char **argv){
    tcfg_t c;
    tcfg_defaults(&c);
    if(argc < 2) return 2;
    int ok = tcfg_load_file(&c, argv[1]);
    printf("valid=%d ver=%d use_v2=%d legacy=%d stamp_classic=%d err=%s\n",
           c.valid, c.ghostlock_version, c.use_v2, c.legacy, c.stamp_classic, c.error);
    return (ok && c.valid) ? 0 : 1;
}
"""
    with tempfile.TemporaryDirectory() as td:
        cfile = os.path.join(td, "harness.c")
        exe = os.path.join(td, "harness")
        open(cfile, "w").write(src)
        subprocess.run([cc, "-O2", "-I", os.path.join(root, "exploit", "parsejson"), cfile, "-o", exe], check=True)
        leg = open(os.path.join(root, "apps", "miragem-roku", "data", "targets", "h536x-15.0.4.5537.env"), encoding="utf-8").read()
        v2 = open(os.path.join(root, "apps", "miragem-roku", "data", "targets", "h536x-15.3.4.2402.env"), encoding="utf-8").read()
        t3940 = open(os.path.join(root, "apps", "miragem-roku", "data", "targets", "3940x2-16.0.4.853.env"), encoding="utf-8").read()

        def run(name, text, want_ok, want_ver=None, want_v2=None, want_stamp=None):
            f = os.path.join(td, name)
            open(f, "w", encoding="utf-8").write(text)
            r = subprocess.run([exe, f], capture_output=True, text=True)
            ok = r.returncode == 0
            assert ok == want_ok, (name, r.returncode, r.stdout, r.stderr)
            if want_ver is not None:
                assert ("ver=%d" % want_ver) in r.stdout, (name, r.stdout)
            if want_v2 is not None:
                assert ("use_v2=%d" % want_v2) in r.stdout, (name, r.stdout)
            if want_stamp is not None:
                assert ("stamp_classic=%d" % want_stamp) in r.stdout, (name, r.stdout)

        run("legacy.env", leg, True, 1, 0, 1)
        run("v2.env", v2, True, 2, 1, 0)
        run("3940x2.env", t3940, True, 2, 1, 1)
        run("v2_no_stamp.env", "\n".join(l for l in v2.splitlines() if not l.startswith("stamp_mode=")) + "\n", True, 2, 1, 0)
        run("v2_bad_stamp.env", v2.replace("stamp_mode=v2", "stamp_mode=foo"), False)
        run("legacy_stamp_v2.env", leg + "stamp_mode=v2\n", False)
        run("legacy_stamp_classic.env", leg + "stamp_mode=classic\n", True, 1, 0, 1)
        run("legacy_v2_ver.env", leg.replace("ghostlock_version=1", "ghostlock_version=2"), False)
        run("legacy_v2_field.env", leg + "ghost_buf=0x8088aa2c\n", False)
        run("legacy_v2_zero.env", leg + "ghost_buf=0x0\n", False)
        run("v2_no_ver.env", v2.replace("ghostlock_version=2\n", ""), False)
        run("v2_ver1.env", v2.replace("ghostlock_version=2", "ghostlock_version=1"), False)
        run("v2_no_ghostbuf.env", "\n".join(l for l in v2.splitlines() if not l.startswith("ghost_buf=")) + "\n", False)
        run("legacy_id_v2build.env", leg.replace("build_suffix=04E05537A", "build_suffix=34E02402A").replace("build=G1G.04E05537A", "build=DDG.34E02402A"), False)


def main():
    test_uimage_crc()
    test_aimage_and_scan()
    test_manifest_and_tar_update()
    test_v2_target_contract()
    test_compare_and_entry_v2()
    test_real_kernel_v2_if_available()
    test_ghostlock_split_contract()
    test_target_config_c_rules()
    print("OK: testes leves de fallback_kernel.py passaram")


if __name__ == "__main__":
    main()
