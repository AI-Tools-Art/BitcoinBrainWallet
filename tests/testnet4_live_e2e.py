#!/usr/bin/env python3
"""
BitcoinBrainWallet Testnet4 实盘全流程端到端回归测试套件（TC-00 ~ TC-08）

覆盖 6 组 Testnet4 脑钱包（非压缩 P2PKH × 3、压缩 P2PKH × 1、Native SegWit P2WPKH × 2）的真实链上闭环：
  - TC-00: 6 组脑钱包派生逐字符核对 & Testnet4 实盘前置余额快照
  - TC-01: 非压缩 P2PKH (W1) -> 单地址转出 (W2) [a. 一次转一个地址 + 默认费率实测]
  - TC-02: 非压缩 P2PKH (W2) -> 4 地址混合拆分 (W3/W4/W5/W6) [b. 一次转多个地址 + 未确认花销 + RBF=关 + 文本粘贴账单]
  - TC-03: 压缩 P2PKH (W4) -> 单地址转出 (W5) [a. 压缩 WIF 保持 Legacy 路径验证]
  - TC-04: Native SegWit (W5, 2 UTXO) -> 2 地址转出 (W6 + W3) [b. 多输入 + 多输出 + 全选/全不选 + BTC/sat 切换]
  - TC-05: Native SegWit (W6, 2 UTXO) -> 单地址归集 (W1) [a. 真实导出离线单文件 .html + file:// 断网签名气隙闭环]
  - TC-06: 非压缩 P2PKH (W3, 2 UTXO) -> 单地址归集 (W1) [a. 多输入非压缩 Legacy + 高级手动抽屉核对]
  - TC-07: 离线防呆与异常拦截回归（错私钥 / 非压缩禁签 SegWit / WIF 误填公开框 / 高矿工费硬锁 / 地址复用 / 跨网广播 / 重复广播）
  - TC-08: 全链账本 1-sat 精确守恒总对账（W1 初始余额 - Σ6笔实际矿工费 === W1 最终余额，W2~W6 全部归零）

用法：
  python3 tests/testnet4_live_e2e.py                  # 执行完整 Testnet4 实盘 6 笔闭环回归
  python3 tests/testnet4_live_e2e.py --sweep-to-w1    # 应急回收：将 W2~W6 残留测试币全部归集回 W1
"""

import hashlib
import json
import os
import re
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.request

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import regression as reg  # noqa: E402

API_BASE = "https://mempool.space/testnet4/api"
EXPLORER_TX = "https://mempool.space/testnet4/tx/"
USER_AGENT = "BitcoinBrainWallet-Testnet4-E2E/1.0"

WALLETS = [
    {
        "id": "W1",
        "passphrase": "12345",
        "compressed": False,
        "kind": "p2pkh_uncompressed",
        "script_type": "p2pkh",
        "expected_addr": "mo4V5VZBCEvd1vrsvpPsgYiJW5e8h9nW6d",
    },
    {
        "id": "W2",
        "passphrase": "123458",
        "compressed": False,
        "kind": "p2pkh_uncompressed",
        "script_type": "p2pkh",
        "expected_addr": "myEtftUmVUXun4eFRPDncLzN91zikr5ppx",
    },
    {
        "id": "W3",
        "passphrase": "123450",
        "compressed": False,
        "kind": "p2pkh_uncompressed",
        "script_type": "p2pkh",
        "expected_addr": "mm9vUhFjHdq5hptrksD856ERWgMa76VD8F",
    },
    {
        "id": "W4",
        "passphrase": "123459",
        "compressed": True,
        "kind": "p2pkh_compressed",
        "script_type": "p2pkh",
        "expected_addr": "mpJCFsJjmA471RK1WSCqrn6QnFUE2AmXg1",
    },
    {
        "id": "W5",
        "passphrase": "123456",
        "compressed": True,
        "kind": "p2wpkh",
        "script_type": "p2wpkh",
        "expected_addr": "tb1quc7r8fukkvpjee4c2mmgln8svcydnmgckhksjy",
    },
    {
        "id": "W6",
        "passphrase": "123457",
        "compressed": True,
        "kind": "p2wpkh",
        "script_type": "p2wpkh",
        "expected_addr": "tb1q2wm4m7lm0z3xxfx8tt6ek0xrzwttzazjv98nk9",
    },
]
WALLET_MAP = {w["id"]: w for w in WALLETS}


# =============================================================================
# 独立纯 Python 比特币交易字节流解析与 ECDSA 密码学验签器
# =============================================================================
def dsha256(data: bytes) -> bytes:
    return hashlib.sha256(hashlib.sha256(data).digest()).digest()


def hash160(data: bytes) -> bytes:
    return reg.ripemd160(hashlib.sha256(data).digest())


def encode_varint(n: int) -> bytes:
    if n < 0xFD:
        return bytes([n])
    if n <= 0xFFFF:
        return b"\xfd" + struct.pack("<H", n)
    if n <= 0xFFFFFFFF:
        return b"\xfe" + struct.pack("<I", n)
    return b"\xff" + struct.pack("<Q", n)


def decode_pubkey_point(pub: bytes):
    if len(pub) == 65 and pub[0] == 0x04:
        x = int.from_bytes(pub[1:33], "big")
        y = int.from_bytes(pub[33:65], "big")
        if (y * y - (x * x * x + 7)) % reg.SECP_P != 0:
            raise AssertionError("Uncompressed pubkey not on secp256k1 curve")
        return (x, y)
    if len(pub) == 33 and pub[0] in (0x02, 0x03):
        x = int.from_bytes(pub[1:33], "big")
        rhs = (pow(x, 3, reg.SECP_P) + 7) % reg.SECP_P
        y = pow(rhs, (reg.SECP_P + 1) // 4, reg.SECP_P)
        if (y * y) % reg.SECP_P != rhs:
            raise AssertionError("Compressed pubkey not on secp256k1 curve")
        if (y % 2) != (pub[0] & 1):
            y = reg.SECP_P - y
        return (x, y)
    raise AssertionError(f"Invalid public key length/prefix: len={len(pub)}")


def parse_strict_bip66_der(der_with_hashtype: bytes):
    """严格按 BIP66 校验 DER 签名格式 + BIP62/BIP146 Low-S，返回 (r, s, sighash_type)。"""
    assert len(der_with_hashtype) >= 9, "DER signature too short"
    sighash = der_with_hashtype[-1]
    assert sighash == 0x01, f"Expected SIGHASH_ALL (0x01), got {hex(sighash)}"
    der = der_with_hashtype[:-1]
    assert der[0] == 0x30 and der[1] == len(der) - 2, "BIP66 outer sequence mismatch"
    assert der[2] == 0x02, "BIP66 r marker invalid"
    r_len = der[3]
    assert r_len > 0, "BIP66 empty r"
    r_bytes = der[4:4 + r_len]
    assert not (r_bytes[0] & 0x80), "BIP66 negative r"
    assert not (r_len > 1 and r_bytes[0] == 0x00 and not (r_bytes[1] & 0x80)), "BIP66 non-minimal r padding"
    pos = 4 + r_len
    assert der[pos] == 0x02, "BIP66 s marker invalid"
    s_len = der[pos + 1]
    assert s_len > 0 and pos + 2 + s_len == len(der), "BIP66 s length mismatch"
    s_bytes = der[pos + 2:pos + 2 + s_len]
    assert not (s_bytes[0] & 0x80), "BIP66 negative s"
    assert not (s_len > 1 and s_bytes[0] == 0x00 and not (s_bytes[1] & 0x80)), "BIP66 non-minimal s padding"
    r = int.from_bytes(r_bytes, "big")
    s = int.from_bytes(s_bytes, "big")
    assert 1 <= r < reg.SECP_N, "r out of range"
    assert 1 <= s <= reg.SECP_N // 2, f"Non-low-S signature detected! s={hex(s)}"
    return r, s, sighash


def verify_ecdsa(z_bytes: bytes, r: int, s: int, pub_bytes: bytes):
    z = int.from_bytes(z_bytes, "big")
    Q = decode_pubkey_point(pub_bytes)
    w = pow(s, reg.SECP_N - 2, reg.SECP_N)
    u1 = (z * w) % reg.SECP_N
    u2 = (r * w) % reg.SECP_N
    P = reg.point_add(reg.scalar_mult(u1), reg.scalar_mult(u2, Q))
    assert P is not None, "ECDSA verify yielded point at infinity"
    assert P[0] % reg.SECP_N == r, "ECDSA signature verification FAILED!"


def py_scriptpubkey_to_testnet_addr(spk: bytes):
    if len(spk) == 22 and spk[0] == 0x00 and spk[1] == 0x14:
        return "P2WPKH", reg.bech32_encode("tb", [0] + reg.convertbits(spk[2:], 8, 5, True))
    if len(spk) == 34 and spk[0] == 0x00 and spk[1] == 0x20:
        return "P2WSH", reg.bech32_encode("tb", [0] + reg.convertbits(spk[2:], 8, 5, True))
    if len(spk) == 34 and spk[0] == 0x51 and spk[1] == 0x20:
        return "P2TR", reg.bech32_encode("tb", [1] + reg.convertbits(spk[2:], 8, 5, True), "bech32m")
    if len(spk) == 25 and spk[:3] == b"\x76\xa9\x14" and spk[23:] == b"\x88\xac":
        return "P2PKH", reg.b58check(b"\x6f" + spk[3:23])
    if len(spk) == 23 and spk[:2] == b"\xa9\x14" and spk[22] == 0x87:
        return "P2SH", reg.b58check(b"\xc4" + spk[2:22])
    return "UNKNOWN", ""


def parse_and_verify_raw_tx_python(raw_hex: str, expected_inputs: list, expected_signer_wallet: dict):
    """
    完全独立于前端 JS，逐字节解析 Raw TX 并对每一个输入执行 BIP66/Low-S + ECDSA 密码学验签。
    expected_inputs: [{"txid": str, "vout": int, "value": int, "script_type": "p2pkh"|"p2wpkh"}]
    """
    raw = bytes.fromhex(raw_hex)
    pos = 0

    def read(n):
        nonlocal pos
        assert pos + n <= len(raw), "Raw TX truncated"
        out = raw[pos:pos + n]
        pos += n
        return out

    def read_varint():
        b = read(1)[0]
        if b < 0xFD:
            return b
        if b == 0xFD:
            v = struct.unpack("<H", read(2))[0]
            assert v >= 0xFD, "Non-minimal varint16"
            return v
        if b == 0xFE:
            v = struct.unpack("<I", read(4))[0]
            assert v > 0xFFFF, "Non-minimal varint32"
            return v
        v = struct.unpack("<Q", read(8))[0]
        assert v > 0xFFFFFFFF, "Non-minimal varint64"
        return v

    version = struct.unpack("<I", read(4))[0]
    is_segwit = False
    if raw[pos:pos + 2] == b"\x00\x01":
        is_segwit = True
        pos += 2

    non_wit_start = pos
    vin_count = read_varint()
    assert vin_count == len(expected_inputs), f"Input count mismatch: {vin_count} vs {len(expected_inputs)}"
    vins = []
    for _ in range(vin_count):
        prev_txid_le = read(32)
        prev_vout = struct.unpack("<I", read(4))[0]
        script_len = read_varint()
        script_sig = read(script_len)
        sequence = struct.unpack("<I", read(4))[0]
        vins.append({
            "txid_le": prev_txid_le,
            "txid": prev_txid_le[::-1].hex(),
            "vout": prev_vout,
            "script_sig": script_sig,
            "sequence": sequence,
            "witness": [],
        })

    vout_count = read_varint()
    vouts = []
    for _ in range(vout_count):
        val = struct.unpack("<Q", read(8))[0]
        pk_len = read_varint()
        spk = read(pk_len)
        otype, oaddr = py_scriptpubkey_to_testnet_addr(spk)
        vouts.append({
            "value": val,
            "script_pubkey": spk,
            "type": otype,
            "address": oaddr,
        })
    non_wit_end = pos

    if is_segwit:
        for i in range(vin_count):
            wcount = read_varint()
            items = []
            for _ in range(wcount):
                wlen = read_varint()
                items.append(read(wlen))
            vins[i]["witness"] = items

    locktime = struct.unpack("<I", read(4))[0]
    assert pos == len(raw), f"Trailing bytes after raw tx: {len(raw) - pos}"

    base_bytes = raw[:4] + raw[non_wit_start:non_wit_end] + raw[-4:]
    txid = dsha256(base_bytes)[::-1].hex()
    wtxid = dsha256(raw)[::-1].hex() if is_segwit else txid
    size = len(raw)
    weight = len(base_bytes) * 3 + size
    vsize = (weight + 3) // 4

    # 独立核对 BIP143 prehashes（若有 SegWit 输入）
    hash_prevouts = dsha256(b"".join(v["txid_le"] + struct.pack("<I", v["vout"]) for v in vins))
    hash_sequence = dsha256(b"".join(struct.pack("<I", v["sequence"]) for v in vins))
    hash_outputs = dsha256(
        b"".join(
            struct.pack("<Q", o["value"]) + encode_varint(len(o["script_pubkey"])) + o["script_pubkey"]
            for o in vouts
        )
    )

    # 对每个输入逐一密码学验签
    for idx, (vin, exp_in) in enumerate(zip(vins, expected_inputs)):
        assert vin["txid"] == exp_in["txid"] and vin["vout"] == exp_in["vout"], (
            f"Input #{idx} outpoint mismatch: {vin['txid']}:{vin['vout']} vs {exp_in['txid']}:{exp_in['vout']}"
        )
        st = exp_in["script_type"]
        if st == "p2wpkh":
            assert is_segwit, "P2WPKH input requires SegWit serialization"
            assert vin["script_sig"] == b"", "P2WPKH scriptSig must be empty"
            assert len(vin["witness"]) == 2, f"P2WPKH witness must have 2 items, got {len(vin['witness'])}"
            sig_bytes, pub_bytes = vin["witness"]
            assert len(pub_bytes) == 33, f"P2WPKH pubkey must be 33B compressed, got {len(pub_bytes)}"
            pkh = hash160(pub_bytes)
            derived_addr = reg.bech32_encode("tb", [0] + reg.convertbits(pkh, 8, 5, True))
            assert derived_addr == expected_signer_wallet["expected_addr"], (
                f"Witness pubkey addr mismatch: {derived_addr} vs {expected_signer_wallet['expected_addr']}"
            )
            r, s, _ = parse_strict_bip66_der(sig_bytes)
            script_code = b"\x76\xa9\x14" + pkh + b"\x88\xac"
            preimage = (
                struct.pack("<I", version)
                + hash_prevouts
                + hash_sequence
                + vin["txid_le"]
                + struct.pack("<I", vin["vout"])
                + encode_varint(len(script_code))
                + script_code
                + struct.pack("<Q", exp_in["value"])
                + struct.pack("<I", vin["sequence"])
                + hash_outputs
                + struct.pack("<I", locktime)
                + struct.pack("<I", 1)
            )
            verify_ecdsa(dsha256(preimage), r, s, pub_bytes)
        else:
            assert not is_segwit, "Pure P2PKH tx must not include SegWit marker/flag"
            ss = vin["script_sig"]
            sig_len = ss[0]
            sig_bytes = ss[1:1 + sig_len]
            pub_len = ss[1 + sig_len]
            pub_bytes = ss[2 + sig_len:2 + sig_len + pub_len]
            assert 2 + sig_len + pub_len == len(ss), "Unexpected extra bytes in P2PKH scriptSig"
            expected_pub_len = 33 if expected_signer_wallet["compressed"] else 65
            assert len(pub_bytes) == expected_pub_len, (
                f"P2PKH pubkey length mismatch: got {len(pub_bytes)}, expected {expected_pub_len}"
            )
            pkh = hash160(pub_bytes)
            derived_addr = reg.b58check(b"\x6f" + pkh)
            assert derived_addr == expected_signer_wallet["expected_addr"], (
                f"scriptSig pubkey addr mismatch: {derived_addr} vs {expected_signer_wallet['expected_addr']}"
            )
            r, s, _ = parse_strict_bip66_der(sig_bytes)
            prev_spk = b"\x76\xa9\x14" + pkh + b"\x88\xac"
            pre = bytearray(struct.pack("<I", version) + encode_varint(len(vins)))
            for j, vj in enumerate(vins):
                pre += vj["txid_le"] + struct.pack("<I", vj["vout"])
                if j == idx:
                    pre += encode_varint(len(prev_spk)) + prev_spk
                else:
                    pre += b"\x00"
                pre += struct.pack("<I", vj["sequence"])
            pre += encode_varint(len(vouts))
            for oj in vouts:
                pre += struct.pack("<Q", oj["value"]) + encode_varint(len(oj["script_pubkey"])) + oj["script_pubkey"]
            pre += struct.pack("<II", locktime, 1)
            verify_ecdsa(dsha256(bytes(pre)), r, s, pub_bytes)

    return {
        "txid": txid,
        "wtxid": wtxid,
        "version": version,
        "is_segwit": is_segwit,
        "size": size,
        "weight": weight,
        "vsize": vsize,
        "locktime": locktime,
        "vins": vins,
        "vouts": vouts,
        "total_out": sum(o["value"] for o in vouts),
    }


# =============================================================================
# Testnet4 mempool.space API 辅助（带温和重试与状态轮询）
# =============================================================================
def api_get(path: str, retries: int = 5):
    url = API_BASE + path
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code == 404:
                raise
            time.sleep(1.5 * (attempt + 1))
        except Exception as e:
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"GET {url} failed after {retries} retries: {last_err}")


def api_post_tx(raw_hex: str) -> str:
    url = API_BASE + "/tx"
    req = urllib.request.Request(
        url,
        data=raw_hex.encode("ascii"),
        headers={"User-Agent": USER_AGENT, "Content-Type": "text/plain"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.read().decode("utf-8").strip()


def get_utxos(addr: str):
    return api_get(f"/address/{addr}/utxo")


def wait_for_tx_and_utxos(txid: str, sender_addr: str, expected_outputs: list, timeout_s: int = 45):
    """等待 Esplora 索引器反映新广播交易，并逐字段核对链上 TX、发款方清空、收款方入账。"""
    deadline = time.time() + timeout_s
    tx_obj = None
    while time.time() < deadline:
        try:
            tx_obj = api_get(f"/tx/{txid}", retries=1)
            if tx_obj and tx_obj.get("txid") == txid:
                break
        except Exception:
            pass
        time.sleep(1.5)
    assert tx_obj is not None, f"On-chain tx {txid} not visible on mempool.space/testnet4 within {timeout_s}s"

    # 等待发款方 UTXO 清空，且每个收款方的目标 outpoint 已可见
    expected_by_addr = {}
    for idx, eo in enumerate(expected_outputs):
        expected_by_addr.setdefault(eo["address"], []).append((txid, idx, eo["value"]))

    while time.time() < deadline:
        sender_utxos = get_utxos(sender_addr)
        sender_cleared = (len(sender_utxos) == 0)
        all_recv_ok = True
        for r_addr, want_list in expected_by_addr.items():
            r_utxos = get_utxos(r_addr)
            found = {(u["txid"], u["vout"], u["value"]) for u in r_utxos}
            for item in want_list:
                if item not in found:
                    all_recv_ok = False
                    break
            if not all_recv_ok:
                break
        if sender_cleared and all_recv_ok:
            return tx_obj
        time.sleep(1.5)

    raise AssertionError(
        f"Timed out waiting for Esplora UTXO index update after tx {txid} "
        f"(sender {sender_addr} utxos={get_utxos(sender_addr)})"
    )


def assert_onchain_tx_matches(tx_obj: dict, py_tx: dict, expected_inputs: list, expected_outputs: list, expected_fee: int, expected_rbf: bool):
    assert tx_obj["txid"] == py_tx["txid"], f"On-chain txid mismatch: {tx_obj['txid']} vs {py_tx['txid']}"
    assert tx_obj["size"] == py_tx["size"], f"On-chain size mismatch: {tx_obj['size']} vs {py_tx['size']}"
    assert tx_obj["weight"] == py_tx["weight"], f"On-chain weight mismatch: {tx_obj['weight']} vs {py_tx['weight']}"
    assert tx_obj["fee"] == expected_fee, f"On-chain fee mismatch: {tx_obj['fee']} vs {expected_fee}"
    assert len(tx_obj["vin"]) == len(expected_inputs), f"On-chain vin count mismatch"
    exp_seq = 0xFFFFFFFD if expected_rbf else 0xFFFFFFFF
    for idx, (chain_in, exp_in) in enumerate(zip(tx_obj["vin"], expected_inputs)):
        assert chain_in["txid"] == exp_in["txid"] and chain_in["vout"] == exp_in["vout"], (
            f"On-chain vin #{idx} mismatch"
        )
        assert chain_in["sequence"] == exp_seq, (
            f"On-chain vin #{idx} sequence mismatch: {hex(chain_in['sequence'])} vs {hex(exp_seq)}"
        )
    assert len(tx_obj["vout"]) == len(expected_outputs), "On-chain vout count mismatch"
    for idx, (chain_out, exp_out) in enumerate(zip(tx_obj["vout"], expected_outputs)):
        assert chain_out["scriptpubkey_address"] == exp_out["address"], (
            f"On-chain vout #{idx} addr mismatch: {chain_out['scriptpubkey_address']} vs {exp_out['address']}"
        )
        assert chain_out["value"] == exp_out["value"], (
            f"On-chain vout #{idx} value mismatch: {chain_out['value']} vs {exp_out['value']}"
        )


def assert_human_json_matches(decoded_json: dict, py_tx: dict, expected_inputs: list, expected_outputs: list, expected_rbf: bool):
    assert decoded_json["txid"] == py_tx["txid"], "Decoded JSON txid mismatch"
    assert decoded_json["network"] == "testnet", f"Decoded JSON network mismatch: {decoded_json['network']}"
    assert decoded_json["isSegWit"] is py_tx["is_segwit"], "Decoded JSON isSegWit mismatch"
    assert decoded_json["size"] == py_tx["size"], "Decoded JSON size mismatch"
    assert decoded_json["vsize"] == py_tx["vsize"], "Decoded JSON vsize mismatch"
    assert decoded_json["weight"] == py_tx["weight"], "Decoded JSON weight mismatch"
    assert decoded_json["totalOutputSats"] == py_tx["total_out"], "Decoded JSON totalOutputSats mismatch"
    assert len(decoded_json["inputs"]) == len(expected_inputs), "Decoded JSON input count mismatch"
    assert len(decoded_json["outputs"]) == len(expected_outputs), "Decoded JSON output count mismatch"

    exp_seq_hex = "0xfffffffd" if expected_rbf else "0xffffffff"
    for idx, (jin, exp_in) in enumerate(zip(decoded_json["inputs"], expected_inputs)):
        assert jin["txid"] == exp_in["txid"] and jin["vout"] == exp_in["vout"], f"JSON input #{idx} outpoint mismatch"
        assert jin["sequence"] == exp_seq_hex, f"JSON input #{idx} sequence mismatch: {jin['sequence']}"
        assert jin["rbf"] is expected_rbf, f"JSON input #{idx} rbf flag mismatch"
        if py_tx["is_segwit"]:
            assert jin["scriptSig"] == "", f"SegWit JSON input #{idx} scriptSig should be empty"
            assert isinstance(jin.get("witness"), list) and len(jin["witness"]) == 2, f"SegWit witness shape invalid"
            assert re.match(r"^<signature placeholder: \d+ bytes>$", jin["witness"][0]), (
                f"SegWit witness[0] placeholder invalid: {jin['witness'][0]}"
            )
            assert jin["witness"][1] == "<public key: 33 bytes>", (
                f"SegWit witness[1] pubkey placeholder invalid: {jin['witness'][1]}"
            )
        else:
            assert "witness" not in jin, "Legacy JSON input should not have witness"
            m = re.match(r"^<signature placeholder: (\d+) bytes>$", jin["scriptSig"])
            assert m, f"Legacy scriptSig placeholder invalid: {jin['scriptSig']}"
            script_len = int(m.group(1))
            assert script_len == len(py_tx["vins"][idx]["script_sig"]), "Legacy scriptSig placeholder byte count mismatch"

    for idx, (jout, exp_out) in enumerate(zip(decoded_json["outputs"], expected_outputs)):
        assert jout["address"] == exp_out["address"], f"JSON output #{idx} address mismatch"
        assert jout["valueSats"] == exp_out["value"], f"JSON output #{idx} valueSats mismatch"


# =============================================================================
# Chrome 浏览器公共辅助 JS 脚本片段
# =============================================================================
JS_HELPERS = r"""
function assert(cond, msg) {
    if (!cond) throw new Error("ASSERT_FAIL: " + msg);
}
function tick(ms) {
    return new Promise(res => setTimeout(res, ms || 40));
}
async function waitUntil(fn, timeoutMs, errMsg) {
    var deadline = Date.now() + (timeoutMs || 25000);
    while (Date.now() < deadline) {
        if (fn()) return;
        await tick(100);
    }
    throw new Error("TIMEOUT: " + (errMsg || "waitUntil"));
}
function setInputVal(el, val) {
    el.value = String(val);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
}
function deriveInBrainWallet(passphrase, compressed) {
    document.getElementById("tabbrainwallet").click();
    var comp = document.getElementById("braincompressed");
    if (comp.checked !== !!compressed) {
        comp.checked = !!compressed;
        comp.dispatchEvent(new Event("change"));
    }
    var pp = document.getElementById("brainpassphrase");
    setInputVal(pp, passphrase);
    var cf = document.getElementById("brainpassphraseconfirm");
    if (cf) setInputVal(cf, passphrase);
    document.getElementById("brainview").click();
    assert(document.getElementById("brainkeyarea").classList.contains("visible"), "Brain wallet result not visible");
    return {
        p2pkh: document.getElementById("brainbtcaddress").textContent.trim(),
        p2wpkh: document.getElementById("brainbtcsegwitaddress").textContent.trim(),
        wif: document.getElementById("brainbtcprivwif").textContent.trim(),
        segwitUnavailable: document.getElementById("brainsegwitblock").classList.contains("segwit-unavailable")
    };
}
function resetPrepOutputRows() {
    var list = document.getElementById("txprepoutlist");
    while (list.children.length > 1) {
        list.lastElementChild.querySelector(".tx-remove-btn").click();
    }
    var row0 = list.children[0];
    setInputVal(row0.querySelector(".tx-out-addr"), "");
    setInputVal(row0.querySelector(".tx-out-amount"), "");
}
"""


def run_live_e2e():
    chrome_bin = reg.find_chrome()
    if not chrome_bin:
        raise RuntimeError("Google Chrome not found")

    # 1. 先用独立 Python 派生并校验 6 组钱包地址
    print("\n=== [TC-00] 脑钱包派生核对 & Testnet4 链上前置快照 ===")
    for w in WALLETS:
        py_w = reg.py_derive_wallet(w["passphrase"], compressed=w["compressed"], testnet=True)
        w["py_p2pkh"] = py_w["address"]
        w["py_p2wpkh"] = py_w["segwitAddress"]
        w["py_wif"] = py_w["privateKeyWif"]
        actual = py_w["segwitAddress"] if w["script_type"] == "p2wpkh" else py_w["address"]
        assert actual == w["expected_addr"], f"{w['id']} expected {w['expected_addr']} != derived {actual}"

    fees_now = api_get("/v1/fees/recommended")
    print(f"  [INFO] Testnet4 当前推荐费率: {fees_now}")
    initial_balances = {}
    for w in WALLETS:
        utxos = get_utxos(w["expected_addr"])
        bal = sum(u["value"] for u in utxos)
        initial_balances[w["id"]] = bal
        print(f"  [INFO] {w['id']} ({w['kind']:18s}) {w['expected_addr']} | UTXOs={len(utxos)} | {bal:,} sat")

    w1_start_bal = initial_balances["W1"]
    assert w1_start_bal >= 20000, f"W1 balance too low ({w1_start_bal} sat); need >= 20,000 sat to run 6-TX E2E"
    for wid in ("W2", "W3", "W4", "W5", "W6"):
        assert initial_balances[wid] == 0, (
            f"Expected {wid} to start at 0 sat for clean conservation audit, got {initial_balances[wid]} sat. "
            f"Run with --sweep-to-w1 first if needed."
        )

    # 动态计算 TC-02 拆分金额（适配任意起始余额，避免 dust 或 >5% 高矿工费）
    if w1_start_bal >= 300000:
        split_w3, split_w4, split_w5 = 60000, 80000, 100000
        tc4_to_w6 = 90000
    else:
        split_w3 = max(5000, int(w1_start_bal * 0.16))
        split_w4 = max(5000, int(w1_start_bal * 0.22))
        split_w5 = max(5000, int(w1_start_bal * 0.27))
        tc4_to_w6 = max(5000, int((split_w4 + split_w5) * 0.5))

    bugs_found = []
    broadcast_ledger = []  # [{"case", "txid", "fee", "vsize", "size", "inputs", "outputs", "rbf"}]

    server = reg.LocalHTTPServer(reg.ROOT)
    base_url = server.start()

    try:
        with reg.ChromeSession(chrome_bin) as cdp:
            cdp.navigate(base_url + "/index.html")

            # -----------------------------------------------------------------
            # TC-00: 浏览器真实 DOM 验证 6 组脑钱包派生 + 顺序 + Testnet4 切换
            # -----------------------------------------------------------------
            r0 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                document.getElementById("netbtnfaucet").click();
                assert(BrainWallet.isTestnet() === true, "Must switch to testnet");
                document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="testnet4"]').click();
                assert(BrainWallet.getTestChain() === "testnet4", "Must select testnet4");
                assert(BrainWallet.getMinPassphraseLength() === 5, "Testnet4 min passphrase must be 5");

                var wallets = {json.dumps(WALLETS)};
                for (var i = 0; i < wallets.length; i++) {{
                    var w = wallets[i];
                    var res = deriveInBrainWallet(w.passphrase, w.compressed);
                    assert(res.p2pkh === w.py_p2pkh, w.id + " P2PKH mismatch: " + res.p2pkh);
                    assert(res.p2wpkh === w.py_p2wpkh, w.id + " P2WPKH mismatch: " + res.p2wpkh);
                    assert(res.wif === w.py_wif, w.id + " WIF mismatch");
                    if (!w.compressed) {{
                        assert(res.segwitUnavailable === true, w.id + " uncompressed should mark segwit unavailable");
                    }} else {{
                        assert(res.segwitUnavailable === false, w.id + " compressed should show segwit");
                        var blocks = Array.from(document.querySelectorAll("#brainkeyarea .key-block"));
                        assert(blocks[0].id === "brainsegwitblock", "SegWit card must appear before Legacy card");
                    }}
                }}
                return {{ ok: true }};
            }})()
            """)
            assert r0["ok"] is True
            print("  [PASS] TC-00 浏览器 6 组 Testnet4 脑钱包派生（含非压缩/压缩/SegWit 卡片排序）100% 匹配")

            # -----------------------------------------------------------------
            # TC-01: W1 (12345, unzipped P2PKH) -> 单地址 W2 (123458)
            #   同时先实测页面默认推荐费率（不改写 #txprepfeerate）以检验真实默认流程！
            # -----------------------------------------------------------------
            print("\n=== [TC-01] 非压缩 P2PKH (W1) -> 单地址转出 (W2) [a. 一次转一个地址] ===")
            w1_utxos_before = get_utxos(WALLET_MAP["W1"]["expected_addr"])
            w1_utxos_sorted = sorted(
                w1_utxos_before,
                key=lambda u: (-u["value"], 0 if u.get("status", {}).get("confirmed") else 1),
            )
            w1_expected_in = [
                {"txid": u["txid"], "vout": u["vout"], "value": u["value"], "script_type": "p2pkh"}
                for u in w1_utxos_sorted
            ]

            r1 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                // 1) 在脑钱包生成 W1 (12345, unzipped)
                deriveInBrainWallet("12345", false);

                // 2) 进入离线签名 & 广播 -> 验证默认停在步骤 ①
                document.getElementById("tabtxsigner").click();
                assert(document.getElementById("txstepbtnprep").classList.contains("active"), "Web must default to Step 1");

                // 3) 点击「填入当前测试网脑钱包地址」（非压缩钱包应自动填入 Legacy 地址 mo4V...）
                document.getElementById("txprepfillbrain").click();
                assert(document.getElementById("txprepaddr").value === {json.dumps(WALLET_MAP["W1"]["expected_addr"])},
                    "txprepfillbrain mismatch: " + document.getElementById("txprepaddr").value);

                // 4) 查询实盘 UTXO
                document.getElementById("txprepfetchbtn").click();
                await waitUntil(() => !document.getElementById("txprepfetchbtn").disabled, 25000, "TC-01 fetch UTXOs");
                assert(!document.getElementById("txpreperror").textContent, "TC-01 fetch error: " + document.getElementById("txpreperror").textContent);
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-item").length === {len(w1_utxos_before)}, "TC-01 UTXO count mismatch");
                assert(getComputedStyle(document.getElementById("txprepfees")).display === "block", "Recommended fees should show");

                var defaultFeeRate = parseFloat(document.getElementById("txprepfeerate").value);

                // 5) 保持默认推荐费率（不人为改大），填单输出 W2 并点「填入剩余全部」
                resetPrepOutputRows();
                var outRow = document.querySelector("#txprepoutlist .tx-output-row");
                setInputVal(outRow.querySelector(".tx-out-addr"), {json.dumps(WALLET_MAP["W2"]["expected_addr"])});
                assert(outRow.querySelector(".tx-addr-type-tag").textContent === "P2PKH", "W2 tag should be P2PKH");
                document.getElementById("txpreprbf").checked = true;
                outRow.querySelector(".tx-fill-rem-btn").click();

                document.getElementById("txprepbuildbtn").click();
                assert(document.getElementById("txprepbillresult").classList.contains("visible"), "TC-01 bill visible");
                var bill1Default = document.getElementById("txprepbilljson").textContent.trim();
                assert(document.querySelectorAll("#txprepbillqr canvas").length === 1, "TC-01 bill QR rendered");

                // 6) 一键导入步骤 ② 并用 W1 非压缩私钥离线签名
                document.getElementById("txprepsendtosign").click();
                assert(!document.getElementById("txpanelsign").classList.contains("tx-step-hidden"), "Step 2 active");
                document.getElementById("txloadbrainwif").click();
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("tx-confirm-match ok") !== -1, "TC-01 confirm card green match");
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("TESTNET · Testnet4") !== -1, "TC-01 confirm card Testnet4 badge");
                var inTypeSel = document.querySelector("#txinputslist .tx-in-type");
                assert(inTypeSel.value === "p2pkh" && inTypeSel.querySelector('option[value="p2wpkh"]').disabled === true,
                    "Uncompressed WIF must lock input type to p2pkh");

                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "TC-01 signed visible");
                var txidDef = document.getElementById("txsignedtxid").textContent.trim();
                var hexDef = document.getElementById("txsignedhex").textContent.trim();
                var jsonDef = JSON.parse(document.getElementById("txsignedjson").textContent.trim());
                var metaDef = document.getElementById("txsignedmeta").textContent.trim();
                assert(document.querySelectorAll("#txsignedqr canvas").length === 1, "TC-01 signed QR rendered");
                assert(document.getElementById("txsignedhex").compareDocumentPosition(document.getElementById("txsignedjson")) & Node.DOCUMENT_POSITION_FOLLOWING,
                    "Decoded JSON must appear below Raw TX Hex");

                // 7) 前往步骤 ③ 尝试广播（真实检验默认推荐费率是否会被节点拒绝！）
                document.getElementById("txfillbroadcast").click();
                assert(!document.getElementById("txpanelbroad").classList.contains("tx-step-hidden"), "Step 3 active");
                var previewHtml = document.getElementById("txbroadcastpreview").innerHTML;
                assert(previewHtml.indexOf(txidDef) !== -1 && previewHtml.indexOf({json.dumps(WALLET_MAP["W2"]["expected_addr"])}) !== -1,
                    "TC-01 broadcast preview missing txid or dest");

                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-01 broadcast default fee");
                var brBox = document.getElementById("txbroadcastresult");
                var defBroadcastOk = brBox.classList.contains("success");
                var defBroadcastText = brBox.textContent.trim();
                var defExplorerHref = defBroadcastOk ? brBox.querySelector("a.tx-br-link").getAttribute("href") : "";

                // 如果默认推荐费率因非压缩体积低估被节点拒绝，则切回步骤 ① 改 2 sat/vB 重建并完成 TC-01 广播以便继续后续用例
                var retryResult = null;
                if (!defBroadcastOk) {{
                    document.getElementById("txstepbtnprep").click();
                    setInputVal(document.getElementById("txprepfeerate"), "2");
                    document.querySelector("#txprepoutlist .tx-output-row .tx-fill-rem-btn").click();
                    document.getElementById("txprepbuildbtn").click();
                    var billRetry = document.getElementById("txprepbilljson").textContent.trim();
                    document.getElementById("txprepsendtosign").click();
                    document.getElementById("txsignbtn").click();
                    assert(document.getElementById("txresultarea").classList.contains("visible"), "TC-01 retry signed");
                    var txidR = document.getElementById("txsignedtxid").textContent.trim();
                    var hexR = document.getElementById("txsignedhex").textContent.trim();
                    var jsonR = JSON.parse(document.getElementById("txsignedjson").textContent.trim());
                    document.getElementById("txfillbroadcast").click();
                    document.getElementById("txbroadcastbtn").click();
                    await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-01 retry broadcast");
                    var brBoxR = document.getElementById("txbroadcastresult");
                    assert(brBoxR.classList.contains("success"), "TC-01 retry broadcast failed: " + brBoxR.textContent);
                    retryResult = {{
                        bill: JSON.parse(billRetry),
                        txid: txidR,
                        hex: hexR,
                        decodedJson: jsonR,
                        explorerHref: brBoxR.querySelector("a.tx-br-link").getAttribute("href")
                    }};
                }}

                return {{
                    defaultFeeRate: defaultFeeRate,
                    defaultAttempt: {{
                        bill: JSON.parse(bill1Default),
                        txid: txidDef,
                        hex: hexDef,
                        decodedJson: jsonDef,
                        meta: metaDef,
                        broadcastOk: defBroadcastOk,
                        broadcastText: defBroadcastText,
                        explorerHref: defExplorerHref
                    }},
                    retryResult: retryResult
                }};
            }})()
            """)

            def_attempt = r1["defaultAttempt"]
            def_py = parse_and_verify_raw_tx_python(def_attempt["hex"], w1_expected_in, WALLET_MAP["W1"])
            def_fee = w1_start_bal - def_py["total_out"]
            def_actual_rate = round(def_fee / def_py["vsize"], 2)
            print(
                f"  [INFO] TC-01 默认费率实测: requested={r1['defaultFeeRate']} sat/vB, "
                f"fee={def_fee} sat, actual_vsize={def_py['vsize']} vB, "
                f"actual_rate={def_actual_rate} sat/vB, broadcastOk={def_attempt['broadcastOk']}"
            )
            if not def_attempt["broadcastOk"]:
                bugs_found.append({
                    "id": "BUG-01",
                    "severity": "HIGH",
                    "case": "TC-01",
                    "summary": (
                        f"步骤 ① 对非压缩 P2PKH 按压缩公钥(148 vB)估算体积，默认 {r1['defaultFeeRate']} sat/vB "
                        f"点「填入剩余全部」后实际费率仅 {def_actual_rate} sat/vB ({def_fee} sat / {def_py['vsize']} vB)，"
                        f"被 Testnet4 节点直接拒绝广播：{def_attempt['broadcastText']}"
                    ),
                })
                print(f"  [BUG]  捕获真实实盘 Bug (BUG-01): {bugs_found[-1]['summary']}")
            elif def_actual_rate < r1["defaultFeeRate"]:
                bugs_found.append({
                    "id": "BUG-01",
                    "severity": "MEDIUM",
                    "case": "TC-01",
                    "summary": (
                        f"步骤 ① 对非压缩 P2PKH 按压缩公钥(148 vB)估算体积，设置 {r1['defaultFeeRate']} sat/vB "
                        f"点「填入剩余全部」后实际费率跌至 {def_actual_rate} sat/vB (< {r1['defaultFeeRate']} sat/vB)；"
                        f"虽本次 Testnet4 节点放行，但在 1 sat/vB 最低转发费率节点（如主网标准节点）会被拒绝"
                    ),
                })
                print(f"  [BUG]  捕获真实实盘缺陷 (BUG-01): {bugs_found[-1]['summary']}")

            tc1_final = r1["retryResult"] if r1["retryResult"] else def_attempt
            tc1_py = parse_and_verify_raw_tx_python(tc1_final["hex"], w1_expected_in, WALLET_MAP["W1"])
            tc1_exp_out = [{"address": WALLET_MAP["W2"]["expected_addr"], "value": tc1_py["vouts"][0]["value"]}]
            tc1_fee = w1_start_bal - tc1_py["total_out"]
            assert tc1_final["txid"] == tc1_py["txid"]
            assert tc1_final["explorerHref"] == EXPLORER_TX + tc1_py["txid"]
            assert_human_json_matches(tc1_final["decodedJson"], tc1_py, w1_expected_in, tc1_exp_out, expected_rbf=True)
            tc1_chain = wait_for_tx_and_utxos(tc1_py["txid"], WALLET_MAP["W1"]["expected_addr"], tc1_exp_out)
            assert_onchain_tx_matches(tc1_chain, tc1_py, w1_expected_in, tc1_exp_out, tc1_fee, expected_rbf=True)
            broadcast_ledger.append({
                "case": "TC-01", "txid": tc1_py["txid"], "hex": tc1_final["hex"],
                "fee": tc1_fee, "vsize": tc1_py["vsize"], "size": tc1_py["size"],
            })
            print(f"  [PASS] TC-01 上链验真通过 | TXID={tc1_py['txid']} | out={tc1_exp_out[0]['value']:,} sat | fee={tc1_fee} sat ({round(tc1_fee/tc1_py['vsize'],2)} sat/vB)")

            # -----------------------------------------------------------------
            # TC-02: W2 (123458, unzipped P2PKH) -> 4 地址混合拆分 (W3/W4/W5/W6)
            #   覆盖：未确认 UTXO、一次转多地址(4-out)、RBF=关、手动粘贴 JSON 账单
            # -----------------------------------------------------------------
            print("\n=== [TC-02] 非压缩 P2PKH (W2) -> 4 地址混合拆分 (W3/W4/W5/W6) [b. 一次转多个地址 + RBF=关] ===")
            w2_in_val = tc1_exp_out[0]["value"]
            w2_expected_in = [{"txid": tc1_py["txid"], "vout": 0, "value": w2_in_val, "script_type": "p2pkh"}]

            r2 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                var w2Info = deriveInBrainWallet("123458", false);
                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnprep").click();

                document.getElementById("txprepfillbrain").click();
                assert(document.getElementById("txprepaddr").value === {json.dumps(WALLET_MAP["W2"]["expected_addr"])}, "W2 fill mismatch");

                document.getElementById("txprepfetchbtn").click();
                await waitUntil(() => !document.getElementById("txprepfetchbtn").disabled, 25000, "TC-02 fetch UTXOs");
                assert(!document.getElementById("txpreperror").textContent, "TC-02 fetch error: " + document.getElementById("txpreperror").textContent);
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-item").length === 1, "W2 should have 1 UTXO");
                // 验证未确认 UTXO 状态徽章（若未恰好秒出块）
                var statusBadge = document.querySelector("#txpreputxolist .tx-utxo-status");
                assert(statusBadge !== null, "UTXO status badge missing");

                // 设置 2 sat/vB，关闭 RBF，构造 4 笔混合输出（2×P2PKH + 2×P2WPKH）
                setInputVal(document.getElementById("txprepfeerate"), "2");
                document.getElementById("txpreprbf").checked = false;

                resetPrepOutputRows();
                for (var a = 0; a < 3; a++) document.getElementById("txprepaddout").click();
                var rows = document.querySelectorAll("#txprepoutlist .tx-output-row");
                assert(rows.length === 4, "Expected 4 output rows");

                var targets = [
                    {{ addr: {json.dumps(WALLET_MAP["W3"]["expected_addr"])}, btc: TxSigner.formatSatsToBtc({split_w3}), tag: "P2PKH" }},
                    {{ addr: {json.dumps(WALLET_MAP["W4"]["expected_addr"])}, btc: TxSigner.formatSatsToBtc({split_w4}), tag: "P2PKH" }},
                    {{ addr: {json.dumps(WALLET_MAP["W5"]["expected_addr"])}, btc: TxSigner.formatSatsToBtc({split_w5}), tag: "P2WPKH" }},
                    {{ addr: {json.dumps(WALLET_MAP["W6"]["expected_addr"])}, btc: null, tag: "P2WPKH" }}
                ];
                for (var i = 0; i < 4; i++) {{
                    setInputVal(rows[i].querySelector(".tx-out-addr"), targets[i].addr);
                    assert(rows[i].querySelector(".tx-addr-type-tag").textContent === targets[i].tag,
                        "Row " + i + " tag mismatch: " + rows[i].querySelector(".tx-addr-type-tag").textContent);
                    if (targets[i].btc !== null) {{
                        setInputVal(rows[i].querySelector(".tx-out-amount"), targets[i].btc);
                    }} else {{
                        rows[i].querySelector(".tx-fill-rem-btn").click();
                    }}
                }}

                document.getElementById("txprepbuildbtn").click();
                assert(document.getElementById("txprepbillresult").classList.contains("visible"), "TC-02 bill visible");
                var billJsonStr = document.getElementById("txprepbilljson").textContent.trim();
                var billObj = JSON.parse(billJsonStr);
                assert(billObj.rbf === false && billObj.out.length === 4 && billObj.in.length === 1, "TC-02 bill schema mismatch");

                // 验证编辑输出/RBF 会自动清除旧账单（不会残留在界面或切换语言时复活），随后重新生成
                document.getElementById("txpreprbf").checked = true;
                document.getElementById("txpreprbf").dispatchEvent(new Event("change"));
                assert(!document.getElementById("txprepbillresult").classList.contains("visible"), "Toggling RBF must clear stale bill");
                document.getElementById("txpreprbf").checked = false;
                document.getElementById("txpreprbf").dispatchEvent(new Event("change"));
                document.getElementById("txprepbuildbtn").click();
                billJsonStr = document.getElementById("txprepbilljson").textContent.trim();
                billObj = JSON.parse(billJsonStr);

                // 测试手动切换到步骤 ② 并粘贴文本导入账单（不点一键跳转按钮）
                document.getElementById("txstepbtnsign").click();
                document.getElementById("txclearbtn").click();
                setInputVal(document.getElementById("txwif"), w2Info.wif);
                setInputVal(document.getElementById("tximportbillinput"), billJsonStr);
                document.getElementById("tximportbillbtn").click();
                assert(document.getElementById("tximportstatus").classList.contains("ok"), "TC-02 manual import failed");
                assert(document.getElementById("txrbf").checked === false, "Imported bill must uncheck txrbf");
                assert(document.querySelectorAll("#txconfirmcard .tx-confirm-out-item").length === 4, "Confirm card must list all 4 outputs");

                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "TC-02 sign visible");
                var txid = document.getElementById("txsignedtxid").textContent.trim();
                var hex = document.getElementById("txsignedhex").textContent.trim();
                var decodedJson = JSON.parse(document.getElementById("txsignedjson").textContent.trim());

                document.getElementById("txfillbroadcast").click();
                // 验证填充新交易到第 ③ 步时，上一笔 TC-01 的成功提示条必须立即清空
                assert(getComputedStyle(document.getElementById("txbroadcastresult")).display === "none",
                    "TC-02 txfillbroadcast must clear stale TC-01 broadcast banner");
                var prevRows = document.querySelectorAll("#txbroadcastpreview .tx-preview-out-row");
                assert(prevRows.length === 4, "Broadcast preview must list 4 outputs");
                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-02 broadcast");
                var brBox = document.getElementById("txbroadcastresult");
                assert(brBox.classList.contains("success"), "TC-02 broadcast failed: " + brBox.textContent);

                return {{
                    txid: txid, hex: hex, decodedJson: decodedJson,
                    explorerHref: brBox.querySelector("a.tx-br-link").getAttribute("href"),
                    billOut: billObj.out
                }};
            }})()
            """)

            tc2_py = parse_and_verify_raw_tx_python(r2["hex"], w2_expected_in, WALLET_MAP["W2"])
            tc2_exp_out = [{"address": o["addr"], "value": o["sats"]} for o in r2["billOut"]]
            tc2_fee = w2_in_val - tc2_py["total_out"]
            assert tc2_fee / tc2_py["vsize"] >= 2.0, f"TC-02 fee rate fell below 2.0 sat/vB: {tc2_fee}/{tc2_py['vsize']}"
            assert r2["txid"] == tc2_py["txid"]
            assert r2["explorerHref"] == EXPLORER_TX + tc2_py["txid"]
            assert_human_json_matches(r2["decodedJson"], tc2_py, w2_expected_in, tc2_exp_out, expected_rbf=False)
            tc2_chain = wait_for_tx_and_utxos(tc2_py["txid"], WALLET_MAP["W2"]["expected_addr"], tc2_exp_out)
            assert_onchain_tx_matches(tc2_chain, tc2_py, w2_expected_in, tc2_exp_out, tc2_fee, expected_rbf=False)
            broadcast_ledger.append({
                "case": "TC-02", "txid": tc2_py["txid"], "hex": r2["hex"],
                "fee": tc2_fee, "vsize": tc2_py["vsize"], "size": tc2_py["size"],
            })
            w6_utxo1_val = tc2_exp_out[3]["value"]
            print(
                f"  [PASS] TC-02 4-out 上链验真通过 | TXID={tc2_py['txid']} | "
                f"W3={split_w3:,}, W4={split_w4:,}, W5={split_w5:,}, W6={w6_utxo1_val:,} | "
                f"fee={tc2_fee} sat ({round(tc2_fee/tc2_py['vsize'],2)} sat/vB) | RBF=false"
            )

            # -----------------------------------------------------------------
            # TC-03: W4 (123459, zipped P2PKH-C) -> 单地址 W5 (123456, P2WPKH)
            #   重点验证：压缩私钥同时拥有 tb1q 与 mpJCFs，导入 Legacy 账单后绝不误切 SegWit！
            # -----------------------------------------------------------------
            print("\n=== [TC-03] 压缩 Legacy P2PKH (W4) -> 单地址转出 (W5) [a. 压缩 WIF 走 Legacy 路径] ===")
            w4_expected_in = [{"txid": tc2_py["txid"], "vout": 1, "value": split_w4, "script_type": "p2pkh"}]

            r3 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                deriveInBrainWallet("123459", true);
                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnprep").click();

                // 手动输入 W4 的压缩 Legacy 地址 mpJCFs...（注意：txprepfillbrain 对压缩钱包会填 tb1q，故此处手动输入 Legacy 地址）
                setInputVal(document.getElementById("txprepaddr"), {json.dumps(WALLET_MAP["W4"]["expected_addr"])});
                document.getElementById("txprepfetchbtn").click();
                await waitUntil(() => !document.getElementById("txprepfetchbtn").disabled, 25000, "TC-03 fetch UTXOs");
                assert(!document.getElementById("txpreperror").textContent, "TC-03 fetch error: " + document.getElementById("txpreperror").textContent);

                setInputVal(document.getElementById("txprepfeerate"), "2");
                document.getElementById("txpreprbf").checked = true;
                resetPrepOutputRows();
                var outRow = document.querySelector("#txprepoutlist .tx-output-row");
                setInputVal(outRow.querySelector(".tx-out-addr"), {json.dumps(WALLET_MAP["W5"]["expected_addr"])});
                outRow.querySelector(".tx-fill-rem-btn").click();

                document.getElementById("txprepbuildbtn").click();
                var billObj = JSON.parse(document.getElementById("txprepbilljson").textContent.trim());
                assert(billObj.in[0].type === "p2pkh", "W4 bill input type must be p2pkh");

                document.getElementById("txprepsendtosign").click();
                document.getElementById("txloadbrainwif").click();
                // 关键断言：加载压缩 WIF 后，输入框脚本类型仍必须保持 p2pkh！
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("tx-confirm-match ok") !== -1,
                    "Compressed WIF must match P2PKH bill from-address");
                assert(document.querySelector("#txinputslist .tx-in-type").value === "p2pkh",
                    "Compressed WIF must keep imported bill scriptType=p2pkh");

                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "TC-03 sign visible");
                var txid = document.getElementById("txsignedtxid").textContent.trim();
                var hex = document.getElementById("txsignedhex").textContent.trim();
                var decodedJson = JSON.parse(document.getElementById("txsignedjson").textContent.trim());
                assert(decodedJson.isSegWit === false, "TC-03 must be Legacy (not SegWit)");

                document.getElementById("txfillbroadcast").click();
                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-03 broadcast");
                var brBox = document.getElementById("txbroadcastresult");
                assert(brBox.classList.contains("success"), "TC-03 broadcast failed: " + brBox.textContent);

                return {{
                    txid: txid, hex: hex, decodedJson: decodedJson,
                    explorerHref: brBox.querySelector("a.tx-br-link").getAttribute("href"),
                    billOut: billObj.out
                }};
            }})()
            """)

            tc3_py = parse_and_verify_raw_tx_python(r3["hex"], w4_expected_in, WALLET_MAP["W4"])
            tc3_exp_out = [{"address": o["addr"], "value": o["sats"]} for o in r3["billOut"]]
            tc3_fee = split_w4 - tc3_py["total_out"]
            assert tc3_fee / tc3_py["vsize"] >= 2.0, f"TC-03 fee rate fell below 2.0 sat/vB: {tc3_fee}/{tc3_py['vsize']}"
            assert r3["txid"] == tc3_py["txid"]
            assert r3["explorerHref"] == EXPLORER_TX + tc3_py["txid"]
            assert_human_json_matches(r3["decodedJson"], tc3_py, w4_expected_in, tc3_exp_out, expected_rbf=True)
            tc3_chain = wait_for_tx_and_utxos(tc3_py["txid"], WALLET_MAP["W4"]["expected_addr"], tc3_exp_out)
            assert_onchain_tx_matches(tc3_chain, tc3_py, w4_expected_in, tc3_exp_out, tc3_fee, expected_rbf=True)
            broadcast_ledger.append({
                "case": "TC-03", "txid": tc3_py["txid"], "hex": r3["hex"],
                "fee": tc3_fee, "vsize": tc3_py["vsize"], "size": tc3_py["size"],
            })
            w5_utxo2_val = tc3_exp_out[0]["value"]
            print(
                f"  [PASS] TC-03 压缩 P2PKH 上链验真通过 | TXID={tc3_py['txid']} | "
                f"scriptSig={len(tc3_py['vins'][0]['script_sig'])}B (33B pubkey) | "
                f"out={w5_utxo2_val:,} sat | fee={tc3_fee} sat ({round(tc3_fee/tc3_py['vsize'],2)} sat/vB)"
            )

            # -----------------------------------------------------------------
            # TC-04: W5 (123456, SegWit P2WPKH, 2 UTXO) -> 2 地址 (W6 + W3)
            #   覆盖：多输入 SegWit + 多输出 + 降序排序 + 全都不选/全选切换 + BTC/sat 单位切换
            # -----------------------------------------------------------------
            print("\n=== [TC-04] Native SegWit (W5, 2 UTXO) -> 2 地址转出 (W6 + W3) [b. 多输入 + 多输出] ===")
            w5_total_in = split_w5 + w5_utxo2_val
            # tx-ui.js 按金额降序排列 UTXO
            w5_expected_in = sorted(
                [
                    {"txid": tc2_py["txid"], "vout": 2, "value": split_w5, "script_type": "p2wpkh"},
                    {"txid": tc3_py["txid"], "vout": 0, "value": w5_utxo2_val, "script_type": "p2wpkh"},
                ],
                key=lambda x: -x["value"],
            )

            r4 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                deriveInBrainWallet("123456", true);
                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnprep").click();

                // 压缩钱包一键填入 tb1q 地址
                document.getElementById("txprepfillbrain").click();
                assert(document.getElementById("txprepaddr").value === {json.dumps(WALLET_MAP["W5"]["expected_addr"])}, "W5 fill mismatch");
                document.getElementById("txprepfetchbtn").click();
                await waitUntil(() => !document.getElementById("txprepfetchbtn").disabled, 25000, "TC-04 fetch UTXOs");
                assert(!document.getElementById("txpreperror").textContent, "TC-04 fetch error: " + document.getElementById("txpreperror").textContent);

                var utxoItems = document.querySelectorAll("#txpreputxolist .tx-utxo-item");
                assert(utxoItems.length === 2, "W5 must have 2 UTXOs, got " + utxoItems.length);
                // 验证降序排列且全选按钮当前为「全都不选」
                var selBtn = document.getElementById("txprepselectall");
                assert(selBtn.classList.contains("is-deselect") && selBtn.textContent.indexOf("全都不选") !== -1,
                    "Select toggle must show 全都不选 when all 2 UTXOs checked, got: " + selBtn.textContent);
                // 点一次变为全都不选 -> 再点一次重新全选
                selBtn.click();
                assert(document.getElementById("txprepsumin").textContent === "0 BTC", "Deselect all must zero input sum");
                assert(!selBtn.classList.contains("is-deselect"), "After deselect, button must show select all");
                selBtn.click();
                assert(selBtn.classList.contains("is-deselect"), "After reselect, button must show 全都不选");

                setInputVal(document.getElementById("txprepfeerate"), "2");
                document.getElementById("txpreprbf").checked = true;
                resetPrepOutputRows();
                document.getElementById("txprepaddout").click();
                var rows = document.querySelectorAll("#txprepoutlist .tx-output-row");
                assert(rows.length === 2, "Expected 2 output rows");
                setInputVal(rows[0].querySelector(".tx-out-addr"), {json.dumps(WALLET_MAP["W6"]["expected_addr"])});
                setInputVal(rows[0].querySelector(".tx-out-amount"), TxSigner.formatSatsToBtc({tc4_to_w6}));
                setInputVal(rows[1].querySelector(".tx-out-addr"), {json.dumps(WALLET_MAP["W3"]["expected_addr"])});
                rows[1].querySelector(".tx-fill-rem-btn").click();

                document.getElementById("txprepbuildbtn").click();
                var billObj = JSON.parse(document.getElementById("txprepbilljson").textContent.trim());
                assert(billObj.in.length === 2 && billObj.out.length === 2, "TC-04 bill must be 2-in 2-out");

                document.getElementById("txprepsendtosign").click();
                document.getElementById("txloadbrainwif").click();

                // 测试 BTC <-> sat 单位精确无损切换
                document.getElementById("txmanualtoggle").click();
                document.getElementById("txunitsat").click();
                assert(document.getElementById("txsuminput").textContent === ({w5_total_in}).toLocaleString("en-US") + " sat",
                    "sat unit sum mismatch: " + document.getElementById("txsuminput").textContent);
                document.getElementById("txunitbtc").click();
                assert(document.getElementById("txsuminput").textContent === TxSigner.formatSatsToBtc({w5_total_in}) + " BTC",
                    "BTC unit sum mismatch after toggle");

                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "TC-04 sign visible");
                var txid = document.getElementById("txsignedtxid").textContent.trim();
                var hex = document.getElementById("txsignedhex").textContent.trim();
                var decodedJson = JSON.parse(document.getElementById("txsignedjson").textContent.trim());
                assert(decodedJson.isSegWit === true && decodedJson.wtxid && decodedJson.wtxid !== decodedJson.txid,
                    "TC-04 SegWit wtxid must differ from txid");

                document.getElementById("txfillbroadcast").click();
                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-04 broadcast");
                var brBox = document.getElementById("txbroadcastresult");
                assert(brBox.classList.contains("success"), "TC-04 broadcast failed: " + brBox.textContent);

                return {{
                    txid: txid, hex: hex, decodedJson: decodedJson,
                    explorerHref: brBox.querySelector("a.tx-br-link").getAttribute("href"),
                    billOut: billObj.out,
                    billIn: billObj.in
                }};
            }})()
            """)

            w5_actual_in = [
                {"txid": i["txid"], "vout": i["vout"], "value": i["sats"], "script_type": i["type"]}
                for i in r4["billIn"]
            ]
            assert {(i["txid"], i["vout"], i["value"]) for i in w5_actual_in} == {
                (i["txid"], i["vout"], i["value"]) for i in w5_expected_in
            }, "TC-04 selected UTXO set mismatch"
            assert w5_actual_in[0]["value"] >= w5_actual_in[1]["value"], "TC-04 UTXOs not sorted descending"

            tc4_py = parse_and_verify_raw_tx_python(r4["hex"], w5_actual_in, WALLET_MAP["W5"])
            tc4_exp_out = [{"address": o["addr"], "value": o["sats"]} for o in r4["billOut"]]
            tc4_fee = w5_total_in - tc4_py["total_out"]
            assert tc4_fee / tc4_py["vsize"] >= 2.0, f"TC-04 fee rate fell below 2.0 sat/vB: {tc4_fee}/{tc4_py['vsize']}"
            assert r4["txid"] == tc4_py["txid"]
            assert r4["explorerHref"] == EXPLORER_TX + tc4_py["txid"]
            assert_human_json_matches(r4["decodedJson"], tc4_py, w5_actual_in, tc4_exp_out, expected_rbf=True)
            tc4_chain = wait_for_tx_and_utxos(tc4_py["txid"], WALLET_MAP["W5"]["expected_addr"], tc4_exp_out)
            assert_onchain_tx_matches(tc4_chain, tc4_py, w5_actual_in, tc4_exp_out, tc4_fee, expected_rbf=True)
            broadcast_ledger.append({
                "case": "TC-04", "txid": tc4_py["txid"], "hex": r4["hex"],
                "fee": tc4_fee, "vsize": tc4_py["vsize"], "size": tc4_py["size"],
            })
            w3_utxo2_val = tc4_exp_out[1]["value"]
            print(
                f"  [PASS] TC-04 2-in/2-out SegWit 上链验真通过 | TXID={tc4_py['txid']} | "
                f"W6+={tc4_to_w6:,}, W3+={w3_utxo2_val:,} | fee={tc4_fee} sat ({round(tc4_fee/tc4_py['vsize'],2)} sat/vB)"
            )

            # -----------------------------------------------------------------
            # TC-05: W6 (123457, SegWit P2WPKH, 2 UTXO) -> 单地址归集 W1
            #   真实气隙闭环：在线生成账单 -> 真实导出离线单文件 .html -> file:// 断网签名 -> 在线广播！
            # -----------------------------------------------------------------
            print("\n=== [TC-05] Native SegWit (W6, 2 UTXO) -> W1 [a. 离线单文件 .html file:// 真气隙签名闭环] ===")
            w6_total_in = w6_utxo1_val + tc4_to_w6

            r5_prep = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnprep").click();
                setInputVal(document.getElementById("txprepaddr"), {json.dumps(WALLET_MAP["W6"]["expected_addr"])});
                document.getElementById("txprepfetchbtn").click();
                await waitUntil(() => !document.getElementById("txprepfetchbtn").disabled, 25000, "TC-05 fetch W6 UTXOs");
                assert(!document.getElementById("txpreperror").textContent, "TC-05 fetch error: " + document.getElementById("txpreperror").textContent);
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-item").length === 2, "W6 must have 2 UTXOs");

                setInputVal(document.getElementById("txprepfeerate"), "2");
                document.getElementById("txpreprbf").checked = true;
                resetPrepOutputRows();
                var outRow = document.querySelector("#txprepoutlist .tx-output-row");
                setInputVal(outRow.querySelector(".tx-out-addr"), {json.dumps(WALLET_MAP["W1"]["expected_addr"])});
                outRow.querySelector(".tx-fill-rem-btn").click();
                document.getElementById("txprepbuildbtn").click();
                var billJsonStr = document.getElementById("txprepbilljson").textContent.trim();

                // 真实导出离线单文件版 (.html)
                var standaloneHtml = await OfflineExport.buildStandaloneHtml();
                return {{ billJsonStr: billJsonStr, standaloneHtml: standaloneHtml }};
            }})()
            """)
            tc5_bill_obj = json.loads(r5_prep["billJsonStr"])
            assert len(tc5_bill_obj["in"]) == 2 and len(tc5_bill_obj["out"]) == 1

            with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as tf:
                tf.write(r5_prep["standaloneHtml"])
                offline_html_path = tf.name

            try:
                # 模拟完全断网的 file:// 离线机环境
                cdp.call("Network.enable")
                cdp.call("Network.emulateNetworkConditions", {
                    "offline": True,
                    "latency": 0,
                    "downloadThroughput": 0,
                    "uploadThroughput": 0,
                })
                cdp.navigate("file://" + offline_html_path)

                r5_off = cdp.eval(f"""
                (async function () {{
                    {JS_HELPERS}
                    assert(location.protocol === "file:", "Must run under file://");
                    assert(document.documentElement.getAttribute("data-standalone") === "true", "Standalone flag missing");
                    assert(BrainWallet.isTestnet() === false, "Offline export must boot on Mainnet BTC");
                    assert(document.getElementById("txstepbtnsign").classList.contains("active"),
                        "Offline export must default to Step 2");

                    // 拦截任何企图发出的网络请求，确保离线签名过程 0 联网
                    var netCalls = 0;
                    window.fetch = function () {{ netCalls++; return Promise.reject(new Error("OFFLINE_BLOCKED")); }};

                    // 切换到水龙头测试网 (Testnet4) -> 验证离线版切网后依然默认停留在步骤 ②
                    document.getElementById("netbtnfaucet").click();
                    document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="testnet4"]').click();
                    assert(document.getElementById("txstepbtnsign").classList.contains("active"),
                        "Offline export must keep Step 2 active after switching to Testnet4");

                    // 在离线单文件中由口令 123457 (zipped) 派生 W6 并一键用于签名
                    deriveInBrainWallet("123457", true);
                    document.getElementById("brainuseforsign").click();
                    assert(!document.getElementById("txpanelsign").classList.contains("tx-step-hidden"), "Step 2 visible");
                    setInputVal(document.getElementById("tximportbillinput"), {json.dumps(r5_prep["billJsonStr"])});
                    document.getElementById("tximportbillbtn").click();
                    assert(document.getElementById("tximportstatus").classList.contains("ok"), "Offline bill import failed");
                    assert(document.getElementById("txconfirmcard").innerHTML.indexOf("tx-confirm-match ok") !== -1,
                        "Offline confirm card match failed");

                    document.getElementById("txsignbtn").click();
                    assert(document.getElementById("txresultarea").classList.contains("visible"), "Offline sign failed");
                    assert(netCalls === 0, "Offline signing attempted network calls: " + netCalls);
                    return {{
                        txid: document.getElementById("txsignedtxid").textContent.trim(),
                        hex: document.getElementById("txsignedhex").textContent.trim(),
                        decodedJson: JSON.parse(document.getElementById("txsignedjson").textContent.trim())
                    }};
                }})()
                """)
            finally:
                # 恢复联网状态并清理临时离线文件
                cdp.call("Network.emulateNetworkConditions", {
                    "offline": False,
                    "latency": 0,
                    "downloadThroughput": -1,
                    "uploadThroughput": -1,
                })
                os.unlink(offline_html_path)

            # 回到在线网页步骤 ③ 广播离线单文件签出的 Raw TX Hex
            cdp.navigate(base_url + "/index.html")
            r5_broad = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                document.getElementById("netbtnfaucet").click();
                document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="testnet4"]').click();
                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnbroad").click();
                setInputVal(document.getElementById("txbroadcasthex"), {json.dumps(r5_off["hex"])});
                var prev = document.getElementById("txbroadcastpreview").innerHTML;
                assert(prev.indexOf({json.dumps(r5_off["txid"])}) !== -1, "Preview missing offline TXID");
                assert(prev.indexOf({json.dumps(WALLET_MAP["W1"]["expected_addr"])}) !== -1, "Preview missing W1 addr");

                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-05 broadcast");
                var brBox = document.getElementById("txbroadcastresult");
                assert(brBox.classList.contains("success"), "TC-05 broadcast failed: " + brBox.textContent);
                return {{ explorerHref: brBox.querySelector("a.tx-br-link").getAttribute("href") }};
            }})()
            """)

            w6_actual_in = [
                {"txid": i["txid"], "vout": i["vout"], "value": i["sats"], "script_type": i["type"]}
                for i in tc5_bill_obj["in"]
            ]
            tc5_py = parse_and_verify_raw_tx_python(r5_off["hex"], w6_actual_in, WALLET_MAP["W6"])
            tc5_exp_out = [{"address": o["addr"], "value": o["sats"]} for o in tc5_bill_obj["out"]]
            tc5_fee = w6_total_in - tc5_py["total_out"]
            assert tc5_fee / tc5_py["vsize"] >= 2.0, f"TC-05 fee rate fell below 2.0 sat/vB: {tc5_fee}/{tc5_py['vsize']}"
            assert r5_off["txid"] == tc5_py["txid"]
            assert r5_broad["explorerHref"] == EXPLORER_TX + tc5_py["txid"]
            assert_human_json_matches(r5_off["decodedJson"], tc5_py, w6_actual_in, tc5_exp_out, expected_rbf=True)
            tc5_chain = wait_for_tx_and_utxos(tc5_py["txid"], WALLET_MAP["W6"]["expected_addr"], tc5_exp_out)
            assert_onchain_tx_matches(tc5_chain, tc5_py, w6_actual_in, tc5_exp_out, tc5_fee, expected_rbf=True)
            broadcast_ledger.append({
                "case": "TC-05", "txid": tc5_py["txid"], "hex": r5_off["hex"],
                "fee": tc5_fee, "vsize": tc5_py["vsize"], "size": tc5_py["size"],
            })
            print(
                f"  [PASS] TC-05 离线单文件真气隙闭环上链验真通过 | TXID={tc5_py['txid']} | "
                f"W1+={tc5_exp_out[0]['value']:,} sat | fee={tc5_fee} sat ({round(tc5_fee/tc5_py['vsize'],2)} sat/vB)"
            )

            # -----------------------------------------------------------------
            # TC-06: W3 (123450, unzipped P2PKH-U, 2 UTXO) -> 单地址归集 W1
            #   覆盖：多输入非压缩 Legacy (2-in -> 1-out)、部分勾选再全选、高级手动抽屉展开核对
            # -----------------------------------------------------------------
            print("\n=== [TC-06] 非压缩 P2PKH (W3, 2 UTXO) -> 单地址归集 (W1) [a. 多输入非压缩 Legacy] ===")
            w3_total_in = split_w3 + w3_utxo2_val

            r6 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                deriveInBrainWallet("123450", false);
                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnprep").click();

                document.getElementById("txprepfillbrain").click();
                assert(document.getElementById("txprepaddr").value === {json.dumps(WALLET_MAP["W3"]["expected_addr"])}, "W3 fill mismatch");
                document.getElementById("txprepfetchbtn").click();
                await waitUntil(() => !document.getElementById("txprepfetchbtn").disabled, 25000, "TC-06 fetch W3 UTXOs");
                assert(!document.getElementById("txpreperror").textContent, "TC-06 fetch error: " + document.getElementById("txpreperror").textContent);

                var chks = document.querySelectorAll("#txpreputxolist .tx-utxo-check");
                assert(chks.length === 2, "W3 must have 2 UTXOs, got " + chks.length);
                // 测试单笔取消勾选 -> 按钮切回全选 -> 再点全选勾选全部 2 笔
                chks[1].click();
                assert(!document.getElementById("txprepselectall").classList.contains("is-deselect"), "Partial check should show Select All");
                document.getElementById("txprepselectall").click();
                assert(document.getElementById("txprepselectall").classList.contains("is-deselect"), "Full check should show Deselect All");

                setInputVal(document.getElementById("txprepfeerate"), "2");
                document.getElementById("txpreprbf").checked = true;
                resetPrepOutputRows();
                var outRow = document.querySelector("#txprepoutlist .tx-output-row");
                setInputVal(outRow.querySelector(".tx-out-addr"), {json.dumps(WALLET_MAP["W1"]["expected_addr"])});
                outRow.querySelector(".tx-fill-rem-btn").click();
                document.getElementById("txprepbuildbtn").click();
                var billJsonStr = document.getElementById("txprepbilljson").textContent.trim();
                var billObj = JSON.parse(billJsonStr);
                assert(billObj.in.length === 2 && billObj.out.length === 1, "TC-06 bill must be 2-in 1-out");

                document.getElementById("txprepsendtosign").click();
                document.getElementById("txloadbrainwif").click();
                // 展开高级手动填写抽屉，核对 2 笔 p2pkh 输入
                document.getElementById("txmanualtoggle").click();
                assert(document.getElementById("txmanualtoggle").getAttribute("aria-expanded") === "true", "Manual drawer should open");
                var inRows = document.querySelectorAll("#txinputslist .tx-input-row");
                assert(inRows.length === 2, "Manual drawer must show 2 input rows");
                assert(inRows[0].querySelector(".tx-in-type").value === "p2pkh" && inRows[1].querySelector(".tx-in-type").value === "p2pkh",
                    "Both manual input rows must be p2pkh");

                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "TC-06 sign visible");
                var txid = document.getElementById("txsignedtxid").textContent.trim();
                var hex = document.getElementById("txsignedhex").textContent.trim();
                var decodedJson = JSON.parse(document.getElementById("txsignedjson").textContent.trim());

                document.getElementById("txfillbroadcast").click();
                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "TC-06 broadcast");
                var brBox = document.getElementById("txbroadcastresult");
                assert(brBox.classList.contains("success"), "TC-06 broadcast failed: " + brBox.textContent);

                return {{
                    txid: txid, hex: hex, decodedJson: decodedJson,
                    explorerHref: brBox.querySelector("a.tx-br-link").getAttribute("href"),
                    billJsonStr: billJsonStr,
                    billIn: billObj.in,
                    billOut: billObj.out
                }};
            }})()
            """)

            w3_actual_in = [
                {"txid": i["txid"], "vout": i["vout"], "value": i["sats"], "script_type": i["type"]}
                for i in r6["billIn"]
            ]
            tc6_py = parse_and_verify_raw_tx_python(r6["hex"], w3_actual_in, WALLET_MAP["W3"])
            tc6_exp_out = [{"address": o["addr"], "value": o["sats"]} for o in r6["billOut"]]
            tc6_fee = w3_total_in - tc6_py["total_out"]
            assert tc6_fee / tc6_py["vsize"] >= 2.0, f"TC-06 fee rate fell below 2.0 sat/vB: {tc6_fee}/{tc6_py['vsize']}"
            assert r6["txid"] == tc6_py["txid"]
            assert r6["explorerHref"] == EXPLORER_TX + tc6_py["txid"]
            assert_human_json_matches(r6["decodedJson"], tc6_py, w3_actual_in, tc6_exp_out, expected_rbf=True)
            tc6_chain = wait_for_tx_and_utxos(tc6_py["txid"], WALLET_MAP["W3"]["expected_addr"], tc6_exp_out)
            assert_onchain_tx_matches(tc6_chain, tc6_py, w3_actual_in, tc6_exp_out, tc6_fee, expected_rbf=True)
            broadcast_ledger.append({
                "case": "TC-06", "txid": tc6_py["txid"], "hex": r6["hex"],
                "fee": tc6_fee, "vsize": tc6_py["vsize"], "size": tc6_py["size"],
            })
            print(
                f"  [PASS] TC-06 2-in/1-out 非压缩 P2PKH 归集验真通过 | TXID={tc6_py['txid']} | "
                f"W1+={tc6_exp_out[0]['value']:,} sat | fee={tc6_fee} sat ({round(tc6_fee/tc6_py['vsize'],2)} sat/vB)"
            )

            # -----------------------------------------------------------------
            # TC-07: 基于真实 Testnet4 账单与交易的 7 项离线防呆与异常拦截回归
            # -----------------------------------------------------------------
            print("\n=== [TC-07] 离线防呆与异常拦截回归（TC-07.1 ~ TC-07.7） ===")
            r7 = cdp.eval(f"""
            (async function () {{
                {JS_HELPERS}
                var w1Wif = {json.dumps(WALLET_MAP["W1"]["py_wif"])};
                var w2Wif = {json.dumps(WALLET_MAP["W2"]["py_wif"])};
                var w5Wif = {json.dumps(WALLET_MAP["W5"]["py_wif"])};
                var w5Addr = {json.dumps(WALLET_MAP["W5"]["expected_addr"])};
                var tc6Bill = {json.dumps(r6["billJsonStr"])};
                var tc5Bill = {json.dumps(r5_prep["billJsonStr"])};
                var tc1Hex = {json.dumps(broadcast_ledger[0]["hex"])};

                // 7.1 错私钥签账单硬拦截（W3 的账单填 W2 私钥）
                document.getElementById("txstepbtnsign").click();
                document.getElementById("txclearbtn").click();
                setInputVal(document.getElementById("tximportbillinput"), tc6Bill);
                document.getElementById("tximportbillbtn").click();
                setInputVal(document.getElementById("txwif"), w2Wif);
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("tx-confirm-match warn") !== -1,
                    "7.1 confirm card must warn key mismatch");
                document.getElementById("txsignbtn").click();
                assert(getComputedStyle(document.getElementById("txerror")).display === "block", "7.1 mismatch error must display");
                assert(!document.getElementById("txresultarea").classList.contains("visible"), "7.1 must not produce signed tx");

                // 7.2 非压缩私钥禁签 SegWit（用 W6 的 SegWit 账单填非压缩 W1 私钥 + 手动 p2wpkh）
                document.getElementById("txclearbtn").click();
                setInputVal(document.getElementById("tximportbillinput"), tc5Bill);
                document.getElementById("tximportbillbtn").click();
                setInputVal(document.getElementById("txwif"), w1Wif);
                document.getElementById("txsignbtn").click();
                assert(getComputedStyle(document.getElementById("txerror")).display === "block", "7.2 uncompressed key on SegWit bill must fail");
                assert(!document.getElementById("txresultarea").classList.contains("visible"), "7.2 must not sign");
                var segErrCode = "";
                try {{
                    TxSigner.signTransaction({{
                        wif: w1Wif, isTestnet: true,
                        inputs: [{{ txid: "aa".repeat(32), vout: 0, valueSats: 50000, scriptType: "p2wpkh" }}],
                        outputs: [{{ address: w5Addr, valueSats: 49000 }}]
                    }});
                }} catch (e) {{ segErrCode = e.code; }}
                assert(segErrCode === "SEGWIT_REQUIRES_COMPRESSED", "7.2 TxSigner must throw SEGWIT_REQUIRES_COMPRESSED, got " + segErrCode);

                // 7.3 私钥误填公开地址框即时擦除拦截（步骤 ① 观察地址框 + 输出地址框，零网络请求）
                document.getElementById("txstepbtnprep").click();
                setInputVal(document.getElementById("txprepaddr"), w1Wif);
                assert(document.getElementById("txprepaddr").value === "", "7.3 prep addr must immediately wipe WIF");
                assert(getComputedStyle(document.getElementById("txpreperror")).display === "block", "7.3 prep error must show");
                var outRow0 = document.querySelector("#txprepoutlist .tx-output-row .tx-out-addr");
                setInputVal(outRow0, w5Wif);
                assert(outRow0.value === "", "7.3 output addr must immediately wipe WIF");
                assert(getComputedStyle(document.getElementById("txprepbuilderr")).display === "block", "7.3 build error must show");

                // 7.4 高矿工费红色硬锁 & 解锁
                document.getElementById("txstepbtnsign").click();
                document.getElementById("txclearbtn").click();
                setInputVal(document.getElementById("tximportbillinput"), tc5Bill);
                document.getElementById("tximportbillbtn").click();
                setInputVal(document.getElementById("txwif"), {json.dumps(WALLET_MAP["W6"]["py_wif"])});
                document.getElementById("txmanualtoggle").click();
                var signOutAmt = document.querySelector("#txoutputslist .tx-output-row .tx-out-amount");
                var origAmt = signOutAmt.value;
                setInputVal(signOutAmt, "0.00001"); // 留出超高矿工费 (> 90%)
                assert(getComputedStyle(document.getElementById("txhighfeegate")).display === "block", "7.4 high fee gate must show");
                assert(document.getElementById("txsignbtn").disabled === true, "7.4 sign btn must be locked");
                document.getElementById("txhighfeeack").checked = true;
                document.getElementById("txhighfeeack").dispatchEvent(new Event("change"));
                assert(document.getElementById("txsignbtn").disabled === false, "7.4 sign btn unlocks after ack");
                setInputVal(signOutAmt, origAmt);
                assert(getComputedStyle(document.getElementById("txhighfeegate")).display === "none", "7.4 gate hides when restored");

                // 7.5 地址复用预警（含大写 TB1Q...）
                var signOutAddr = document.querySelector("#txoutputslist .tx-output-row .tx-out-addr");
                setInputVal(signOutAddr, {json.dumps(WALLET_MAP["W6"]["expected_addr"].upper())});
                assert(getComputedStyle(document.getElementById("txreusewarn")).display === "block", "7.5 uppercase TB1Q reuse warn must show");

                // 7.6 防双花冲突广播校验：用 W2 私钥签一笔与已广播非 RBF TC-02 冲突的双花交易（花费同一个 tc1:0），验证节点真实拒绝且 UI 展示节点 RPC 报错
                var conflictTx = TxSigner.signTransaction({{
                    wif: w2Wif,
                    isTestnet: true,
                    inputs: [{{ txid: {json.dumps(tc1_py["txid"])}, vout: 0, valueSats: {w2_in_val}, scriptType: "p2pkh" }}],
                    outputs: [{{ address: {json.dumps(WALLET_MAP["W1"]["expected_addr"])}, valueSats: {w2_in_val - 500} }}],
                    rbf: false
                }});
                await tick(2000); // 温和间隔避免触发公共节点短时限流
                document.getElementById("txstepbtnbroad").click();
                setInputVal(document.getElementById("txbroadcasthex"), conflictTx.rawHex);
                document.getElementById("txbroadcastbtn").click();
                await waitUntil(() => !document.getElementById("txbroadcastbtn").disabled, 25000, "7.6 double-spend broadcast");
                var dupBox = document.getElementById("txbroadcastresult");
                assert(dupBox.classList.contains("error") && !dupBox.classList.contains("success"),
                    "7.6 conflicting double-spend must enter error state, got: " + dupBox.textContent);
                var dupErrMsg = dupBox.textContent.trim();
                assert(/rpc error|conflict|missingorspent|bad-txns/i.test(dupErrMsg),
                    "7.6 expected authentic Bitcoin node rejection message, got: " + dupErrMsg);

                // 7.7 跨网强隔离：将在 Testnet4 刚签出的 TC-06 交易切到「主网 BTC」尝试广播 -> 必须本地拦截，零主网请求！
                var tc6Hex = {json.dumps(r6["hex"])};
                document.getElementById("netbtnmainnet").click();
                assert(BrainWallet.isTestnet() === false, "Switched to Mainnet");
                var mainnetFetchCalled = false;
                var origFetch = window.fetch;
                window.fetch = function () {{ mainnetFetchCalled = true; return Promise.reject(new Error("MAINNET_BLOCKED")); }};
                try {{
                    document.getElementById("tabtxsigner").click();
                    document.getElementById("txstepbtnbroad").click();
                    setInputVal(document.getElementById("txbroadcasthex"), tc6Hex);
                    document.getElementById("txbroadcastbtn").click();
                    await tick(80);
                    var crossBox = document.getElementById("txbroadcastresult");
                    assert(crossBox.classList.contains("error"), "7.6 cross-network broadcast must fail");
                    assert(mainnetFetchCalled === false, "7.6 MUST NOT send any request to mainnet!");
                }} finally {{
                    window.fetch = origFetch;
                }}

                return {{ ok: true, dupErrMsg: dupErrMsg }};
            }})()
            """)
            assert r7["ok"] is True
            print(f"  [PASS] TC-07 全部 7 项离线防呆/跨网隔离/重复广播拦截通过（重复广播节点报错: {r7['dupErrMsg'][:90]}）")
            assert not cdp.exceptions and not cdp.console_errors, (
                f"Browser runtime/console errors detected: {cdp.exceptions} {cdp.console_errors}"
            )

        # -----------------------------------------------------------------
        # TC-08: 全链账本 1-sat 精确守恒总对账
        # -----------------------------------------------------------------
        print("\n=== [TC-08] 全链账本 1-sat 精确守恒总对账 ===")
        total_fees_onchain = 0
        for rec in broadcast_ledger:
            tx_info = api_get(f"/tx/{rec['txid']}")
            assert tx_info["fee"] == rec["fee"], f"{rec['case']} fee mismatch on final audit"
            total_fees_onchain += tx_info["fee"]
            print(f"  [TX]   {rec['case']} | fee={tx_info['fee']:4d} sat | {rec['vsize']:3d} vB | {EXPLORER_TX}{rec['txid']}")

        final_balances = {}
        for w in WALLETS:
            utxos = get_utxos(w["expected_addr"])
            bal = sum(u["value"] for u in utxos)
            final_balances[w["id"]] = (len(utxos), bal)
            print(f"  [END]  {w['id']} {w['expected_addr']} | UTXOs={len(utxos)} | {bal:,} sat")

        w1_end_cnt, w1_end_bal = final_balances["W1"]
        expected_w1_end = w1_start_bal - total_fees_onchain
        assert w1_end_bal == expected_w1_end, (
            f"CONSERVATION MISMATCH! start={w1_start_bal} - fees={total_fees_onchain} != end={w1_end_bal}"
        )
        for wid in ("W2", "W3", "W4", "W5", "W6"):
            cnt, bal = final_balances[wid]
            assert cnt == 0 and bal == 0, f"Residual balance on {wid}: count={cnt}, bal={bal}"

        print(
            f"  [PASS] 账本守恒精确到 0 sat 误差：{w1_start_bal:,} - {total_fees_onchain:,} = {w1_end_bal:,} sat "
            f"(W1 含 {w1_end_cnt} 笔回流 UTXO，W2~W6 全部归零)"
        )

        print("\n============================================================")
        if bugs_found:
            print(f"LIVE E2E COMPLETED WITH {len(bugs_found)} BUG(S) DISCOVERED:")
            for b in bugs_found:
                print(f"  - [{b['id']}][{b['severity']}] ({b['case']}) {b['summary']}")
            print("============================================================")
            return 1
        print("ALL TESTNET4 LIVE E2E TESTS (TC-00 ~ TC-08) PASSED WITH 0 BUGS!")
        print("============================================================")
        return 0
    finally:
        server.stop()


def sweep_all_to_w1():
    """应急辅助：若此前运行中断导致 W2~W6 残留测试币，通过 Chrome 本地签名全部归集回 W1。"""
    print("=== [SWEEP] 检查 W2~W6 残留余额并归集至 W1 ===")
    chrome_bin = reg.find_chrome()
    server = reg.LocalHTTPServer(reg.ROOT)
    base_url = server.start()
    try:
        with reg.ChromeSession(chrome_bin) as cdp:
            cdp.navigate(base_url + "/index.html")
            for w in WALLETS[1:]:
                utxos = get_utxos(w["expected_addr"])
                total = sum(u["value"] for u in utxos)
                if total == 0:
                    print(f"  [SKIP] {w['id']} 0 sat")
                    continue
                py_w = reg.py_derive_wallet(w["passphrase"], compressed=w["compressed"], testnet=True)
                inputs_js = [
                    {"txid": u["txid"], "vout": u["vout"], "valueSats": u["value"], "scriptType": w["script_type"]}
                    for u in utxos
                ]
                res = cdp.eval(f"""
                (function () {{
                    var inputs = {json.dumps(inputs_js)};
                    var estVsize = TxSigner.estimateVsize(inputs, [{{ type: "P2PKH" }}], {json.dumps(w["compressed"])});
                    var fee = Math.max(estVsize * 2, 400);
                    var outSats = {total} - fee;
                    if (outSats <= 546) throw new Error("Too small to sweep: " + outSats);
                    return TxSigner.signTransaction({{
                        wif: {json.dumps(py_w["privateKeyWif"])},
                        isTestnet: true,
                        inputs: inputs,
                        outputs: [{{ address: {json.dumps(WALLET_MAP["W1"]["expected_addr"])}, valueSats: outSats }}],
                        rbf: true
                    }});
                }})()
                """)
                txid = api_post_tx(res["rawHex"])
                print(f"  [SWEPT] {w['id']} ({total:,} sat) -> W1 | TXID={txid}")
    finally:
        server.stop()


if __name__ == "__main__":
    if "--sweep-to-w1" in sys.argv:
        sweep_all_to_w1()
        sys.exit(0)
    sys.exit(run_live_e2e())
