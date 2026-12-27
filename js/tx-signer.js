/**
 * 比特币离线交易构造、签名与解析核心模块（纯本地计算，零网络请求）
 * - 支持输入类型：Native SegWit P2WPKH (BIP141/BIP143) 与 Legacy P2PKH（含混合输入）
 * - 支持输出地址：P2PKH (1.../m.../n...)、P2SH (3.../2...)、P2WPKH/P2WSH (bc1q.../tb1q...)、Taproot P2TR (bc1p.../tb1p...)
 * - 签名算法：RFC 6979 确定性 ECDSA (HMAC-SHA256) + BIP62/BIP146 Low-S 规范化 + BIP66 严格 DER 编码 + 签名自校验
 */
(function (global) {
	var MAX_SATOSHIS = 2100000000000000; // 21,000,000 BTC
	var MAX_BILL_INPUTS = 200;
	var MAX_BILL_OUTPUTS = 200;
	var MAX_BILL_JSON_CHARS = 200000;
	var SIGHASH_ALL = 0x01;
	var DEFAULT_VERSION = 2;
	var SEQ_RBF = 0xfffffffd;
	var SEQ_FINAL = 0xffffffff;

	var ecparams = EllipticCurve.getSECCurveByName("secp256k1");
	var CURVE_N = ecparams.getN();
	var HALF_N = CURVE_N.shiftRight(1);

	function createError(code, detail) {
		var err = new Error(code + (detail ? ": " + detail : ""));
		err.code = code;
		err.detail = detail || "";
		return err;
	}

	function dsha256(bytes) {
		return Crypto.SHA256(Crypto.SHA256(bytes, { asBytes: true }), { asBytes: true });
	}

	function hmacSha256(keyBytes, msgBytes) {
		return Crypto.HMAC(Crypto.SHA256, msgBytes, keyBytes, { asBytes: true });
	}

	function hexToBytes(hex) {
		if (typeof hex !== "string") return null;
		var clean = hex.replace(/\s+/g, "");
		if (clean.length === 0 || (clean.length % 2) !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
			return null;
		}
		var out = [];
		for (var i = 0; i < clean.length; i += 2) {
			out.push(parseInt(clean.substr(i, 2), 16));
		}
		return out;
	}

	function bytesToHex(bytes) {
		var hex = [];
		for (var i = 0; i < bytes.length; i++) {
			var b = bytes[i] & 0xff;
			hex.push((b < 16 ? "0" : "") + b.toString(16));
		}
		return hex.join("");
	}

	function reverseBytes(bytes) {
		var out = [];
		for (var i = bytes.length - 1; i >= 0; i--) {
			out.push(bytes[i]);
		}
		return out;
	}

	function pad32(bytes) {
		var out = bytes.slice(0);
		while (out.length < 32) {
			out.unshift(0x00);
		}
		if (out.length > 32) {
			out = out.slice(out.length - 32);
		}
		return out;
	}

	function writeUint32LE(n) {
		var v = n >>> 0;
		return [
			v & 0xff,
			(v >>> 8) & 0xff,
			(v >>> 16) & 0xff,
			(v >>> 24) & 0xff
		];
	}

	function writeUint64LE(n) {
		if (typeof n !== "number" || !isFinite(n) || Math.floor(n) !== n || n < 0 || n > MAX_SATOSHIS) {
			throw createError("INVALID_AMOUNT");
		}
		var lo = n % 0x100000000;
		var hi = Math.floor(n / 0x100000000);
		return [
			lo & 0xff,
			(lo >>> 8) & 0xff,
			(lo >>> 16) & 0xff,
			(lo >>> 24) & 0xff,
			hi & 0xff,
			(hi >>> 8) & 0xff,
			(hi >>> 16) & 0xff,
			(hi >>> 24) & 0xff
		];
	}

	function writeVarInt(n) {
		if (n < 0xfd) {
			return [n];
		}
		if (n <= 0xffff) {
			return [0xfd, n & 0xff, (n >>> 8) & 0xff];
		}
		if (n <= 0xffffffff) {
			return [0xfe].concat(writeUint32LE(n));
		}
		return [0xff].concat(writeUint64LE(n));
	}

	function pushData(dataBytes) {
		var len = dataBytes.length;
		if (len < 0x4c) {
			return [len].concat(dataBytes);
		}
		if (len <= 0xff) {
			return [0x4c, len].concat(dataBytes);
		}
		if (len <= 0xffff) {
			return [0x4d, len & 0xff, (len >>> 8) & 0xff].concat(dataBytes);
		}
		throw createError("SCRIPT_DATA_TOO_LARGE");
	}

	function wipeBytes(arr) {
		if (!arr || !arr.length) return;
		for (var i = 0; i < arr.length; i++) {
			arr[i] = 0;
		}
	}

	function parseStrictUint(val, maxVal) {
		if (typeof val === "boolean" || val === null || val === undefined) return null;
		if (typeof val === "string") {
			var s = val.trim();
			if (!/^\d+$/.test(s)) return null;
			var nStr = Number(s);
			if (!isFinite(nStr) || Math.floor(nStr) !== nStr || nStr < 0 || nStr > maxVal) return null;
			return nStr;
		}
		if (typeof val === "number") {
			if (!isFinite(val) || Math.floor(val) !== val || val < 0 || val > maxVal) return null;
			return val;
		}
		return null;
	}

	// 纯字符串精确解析 BTC / sat 金额为整数聪（避免浮点误差，并严格杜绝欧洲小数逗号被误删放大 100x/1000x）
	function parseAmountToSats(input, unit) {
		if (input === null || input === undefined || typeof input === "boolean") return null;
		var str = String(input).trim();
		if (!str) return null;

		if (unit === "sat") {
			if (/^[1-9]\d{0,2}(,\d{3})+$/.test(str)) {
				str = str.replace(/,/g, "");
			}
			if (!/^\d+$/.test(str)) return null;
			var satVal = parseInt(str, 10);
			if (!isFinite(satVal) || satVal < 0 || satVal > MAX_SATOSHIS) return null;
			return satVal;
		}

		// 默认按 BTC 解析（最多 8 位小数，严禁逗号以防 "0,01" 被误解为 "1 BTC"）
		if (!/^\d+(\.\d{1,8})?$/.test(str)) return null;
		var parts = str.split(".");
		var wholeStr = parts[0];
		var fracStr = parts[1] || "";
		while (fracStr.length < 8) {
			fracStr += "0";
		}
		var whole = parseInt(wholeStr, 10);
		var frac = parseInt(fracStr, 10);
		var total = whole * 100000000 + frac;
		if (!isFinite(total) || total < 0 || total > MAX_SATOSHIS) return null;
		return total;
	}

	function formatSatsToBtc(sats) {
		if (typeof sats !== "number" || !isFinite(sats)) return "0";
		var neg = sats < 0;
		var abs = Math.abs(Math.round(sats));
		var whole = Math.floor(abs / 100000000);
		var frac = String(abs % 100000000);
		while (frac.length < 8) frac = "0" + frac;
		frac = frac.replace(/0+$/, "");
		return (neg ? "-" : "") + whole + (frac ? "." + frac : "");
	}

	// 解析并校验 WIF 私钥（支持主网 0x80 与测试网 0xEF，压缩与非压缩）
	function parseWif(wifStr, isTestnet) {
		var clean = String(wifStr || "").trim();
		if (!clean) {
			throw createError("WIF_EMPTY");
		}
		// 合法 WIF 固定为 51 或 52 位 Base58，前置长度上限防止超长字符串触发 Base58 O(N^3) 卡死
		if (clean.length < 50 || clean.length > 54) {
			throw createError("WIF_INVALID");
		}
		var bytes;
		try {
			bytes = Bitcoin.Base58.decode(clean);
		} catch (e) {
			throw createError("WIF_INVALID");
		}
		if (bytes.length !== 37 && bytes.length !== 38) {
			throw createError("WIF_INVALID");
		}
		var payloadLen = bytes.length - 4;
		var payload = bytes.slice(0, payloadLen);
		var checksum = dsha256(payload);
		for (var i = 0; i < 4; i++) {
			if (checksum[i] !== bytes[payloadLen + i]) {
				throw createError("WIF_CHECKSUM");
			}
		}

		var version = payload[0];
		var expectedVersion = isTestnet ? 0xef : 0x80;
		if (version !== expectedVersion) {
			if (version === 0x80 || version === 0xef) {
				throw createError("WIF_NETWORK_MISMATCH");
			}
			throw createError("WIF_INVALID");
		}

		var compressed = false;
		var privBytes;
		if (payload.length === 34) {
			if (payload[33] !== 0x01) {
				throw createError("WIF_INVALID");
			}
			compressed = true;
			privBytes = payload.slice(1, 33);
		} else if (payload.length === 33) {
			compressed = false;
			privBytes = payload.slice(1, 33);
		} else {
			throw createError("WIF_INVALID");
		}

		var d = BigInteger.fromByteArrayUnsigned(privBytes);
		if (d.compareTo(BigInteger.ONE) < 0 || d.compareTo(CURVE_N) >= 0) {
			throw createError("WIF_INVALID");
		}

		var pubPoint = ecparams.getG().multiply(d);
		var pubKeyBytes = pubPoint.getEncoded(compressed ? 1 : 0);
		var pubKeyHash = Bitcoin.Util.sha256ripe160(pubKeyBytes);

		var addrVersion = isTestnet ? 0x6f : 0x00;
		var p2pkhPayload = [addrVersion].concat(pubKeyHash);
		var p2pkhCheck = dsha256(p2pkhPayload).slice(0, 4);
		var p2pkhAddress = Bitcoin.Base58.encode(p2pkhPayload.concat(p2pkhCheck));

		var p2wpkhAddress = "";
		if (compressed && global.Bech32) {
			var hrp = isTestnet ? "tb" : "bc";
			p2wpkhAddress = global.Bech32.encodeSegWitAddress(hrp, 0, pubKeyHash);
		}

		return {
			wif: clean,
			privBigInt: d,
			privBytes: privBytes,
			compressed: compressed,
			pubPoint: pubPoint,
			pubKeyBytes: pubKeyBytes,
			pubKeyHash: pubKeyHash,
			p2pkhAddress: p2pkhAddress,
			p2wpkhAddress: p2wpkhAddress
		};
	}

	// 仅返回 WIF 派生的公开信息（不保留原始私钥字节/大整数，供 UI 长期持有）
	function inspectWif(wifStr, isTestnet) {
		var full = parseWif(wifStr, isTestnet);
		try {
			return {
				compressed: full.compressed,
				p2pkhAddress: full.p2pkhAddress,
				p2wpkhAddress: full.p2wpkhAddress
			};
		} finally {
			wipeBytes(full.privBytes);
			full.privBigInt = null;
			full.wif = "";
		}
	}

	// 规范化比特币地址用于比对（Bech32 不区分大小写统一转小写，Base58 严格保留大小写）
	function normalizeAddress(address) {
		var clean = String(address || "").trim();
		var lower = clean.toLowerCase();
		if (lower.indexOf("bc1") === 0 || lower.indexOf("tb1") === 0) {
			return lower;
		}
		return clean;
	}

	// 检测用户是否误把 WIF 私钥粘贴进了公开地址框（防止私钥回显到错误提示或被发送到联网节点）
	function looksLikeWif(str) {
		var clean = String(str || "").trim();
		if (clean.length < 50 || clean.length > 54) return false;
		if (!/^[5KL9c][1-9A-HJ-NP-Za-km-z]{49,53}$/.test(clean)) return false;
		try {
			var b = Bitcoin.Base58.decode(clean);
			if (b.length !== 37 && b.length !== 38) return false;
			var pLen = b.length - 4;
			var p = b.slice(0, pLen);
			var chk = dsha256(p);
			for (var i = 0; i < 4; i++) {
				if (chk[i] !== b[pLen + i]) return false;
			}
			return p[0] === 0x80 || p[0] === 0xef;
		} catch (e) {
			return false;
		}
	}

	// 将任意标准比特币地址解码为 scriptPubKey
	function addressToScriptPubKey(address, isTestnet) {
		var clean = String(address || "").trim();
		if (!clean) {
			throw createError("ADDRESS_EMPTY");
		}
		// 严禁将 WIF 私钥误当作收款地址，且绝不在错误信息中回显私钥原文
		if (looksLikeWif(clean)) {
			throw createError("PRIVATE_KEY_AS_ADDRESS");
		}
		if (clean.length > 90) {
			throw createError("ADDRESS_INVALID", clean.slice(0, 32) + "...");
		}

		// 1. 尝试 Bech32 / Bech32m (bc1q / bc1p / tb1q / tb1p)
		var lower = clean.toLowerCase();
		if (lower.indexOf("bc1") === 0 || lower.indexOf("tb1") === 0) {
			var expectedHrp = isTestnet ? "tb" : "bc";
			var otherHrp = isTestnet ? "bc" : "tb";
			if (!global.Bech32 || typeof global.Bech32.decodeSegWitAddress !== "function") {
				throw createError("ADDRESS_INVALID", clean);
			}
			var decoded = global.Bech32.decodeSegWitAddress(expectedHrp, clean);
			if (!decoded) {
				if (global.Bech32.decodeSegWitAddress(otherHrp, clean)) {
					throw createError("ADDRESS_NETWORK_MISMATCH", clean);
				}
				throw createError("ADDRESS_INVALID", clean);
			}
			// 仅允许当前比特币已激活的标准隔离见证版本：v0 (P2WPKH/P2WSH) 与 v1 (Taproot P2TR)
			// 拒绝未定义的 v2..v16 未来版本，防止误转导致资金损失
			if (decoded.version !== 0 && decoded.version !== 1) {
				throw createError("ADDRESS_INVALID", clean);
			}
			var verOp = (decoded.version === 0) ? 0x00 : (0x50 + decoded.version);
			var script = [verOp, decoded.program.length].concat(decoded.program);
			var type = "SEGWIT";
			if (decoded.version === 0 && decoded.program.length === 20) type = "P2WPKH";
			else if (decoded.version === 0 && decoded.program.length === 32) type = "P2WSH";
			else if (decoded.version === 1 && decoded.program.length === 32) type = "P2TR";
			else throw createError("ADDRESS_INVALID", clean);
			return {
				type: type,
				scriptPubKey: script,
				dustLimit: (type === "P2WPKH") ? 294 : (type === "P2TR" ? 330 : 546)
			};
		}

		// 2. 尝试 Base58Check (P2PKH / P2SH)，长度上限 40 防止超长输入触发 Base58 BigInteger 拒绝服务
		if (clean.length < 25 || clean.length > 40) {
			var safeDetail = /^[5KL9c][1-9A-HJ-NP-Za-km-z]{45,}$/.test(clean) ? "[REDACTED]" : clean;
			throw createError("ADDRESS_INVALID", safeDetail);
		}
		var b58;
		try {
			b58 = Bitcoin.Base58.decode(clean);
		} catch (e) {
			throw createError("ADDRESS_INVALID", clean);
		}
		if (b58.length !== 25) {
			throw createError("ADDRESS_INVALID", clean);
		}
		var body = b58.slice(0, 21);
		var check = dsha256(body);
		for (var i = 0; i < 4; i++) {
			if (check[i] !== b58[21 + i]) {
				throw createError("ADDRESS_INVALID", clean);
			}
		}

		var ver = body[0];
		var hash20 = body.slice(1, 21);
		var p2pkhVer = isTestnet ? 0x6f : 0x00;
		var p2shVer = isTestnet ? 0xc4 : 0x05;
		var otherP2pkh = isTestnet ? 0x00 : 0x6f;
		var otherP2sh = isTestnet ? 0x05 : 0xc4;

		if (ver === p2pkhVer) {
			return {
				type: "P2PKH",
				scriptPubKey: [0x76, 0xa9, 0x14].concat(hash20).concat([0x88, 0xac]),
				dustLimit: 546
			};
		}
		if (ver === p2shVer) {
			return {
				type: "P2SH",
				scriptPubKey: [0xa9, 0x14].concat(hash20).concat([0x87]),
				dustLimit: 540
			};
		}
		if (ver === otherP2pkh || ver === otherP2sh) {
			throw createError("ADDRESS_NETWORK_MISMATCH", clean);
		}
		throw createError("ADDRESS_INVALID", clean);
	}

	// BIP66 严格 DER 整数编码（无多余前导 0，高位 >= 0x80 时补 0x00）
	function encodeDerInt(bigIntVal) {
		var bytes = bigIntVal.toByteArrayUnsigned();
		while (bytes.length > 1 && bytes[0] === 0x00) {
			bytes.shift();
		}
		if (bytes.length === 0) {
			bytes = [0x00];
		}
		if (bytes[0] & 0x80) {
			bytes.unshift(0x00);
		}
		return bytes;
	}

	function encodeStrictDer(r, s) {
		var rBytes = encodeDerInt(r);
		var sBytes = encodeDerInt(s);
		var seq = [0x02, rBytes.length].concat(rBytes).concat([0x02, sBytes.length]).concat(sBytes);
		return [0x30, seq.length].concat(seq);
	}

	// RFC 6979 (SHA-256) 确定性 ECDSA 签名 + BIP62/BIP146 Low-S + 自校验
	function signRfc6979(hashBytes, keyInfo) {
		if (!hashBytes || hashBytes.length !== 32) {
			throw createError("SIGN_INVALID_HASH");
		}
		var d = keyInfo.privBigInt;
		var xOctets = pad32(keyInfo.privBytes);
		var e = BigInteger.fromByteArrayUnsigned(hashBytes);
		var h1ModN = e.mod(CURVE_N);
		var h1Octets = pad32(h1ModN.toByteArrayUnsigned());

		var V = [];
		var K = [];
		for (var i = 0; i < 32; i++) {
			V.push(0x01);
			K.push(0x00);
		}

		try {
			K = hmacSha256(K, V.concat([0x00]).concat(xOctets).concat(h1Octets));
			V = hmacSha256(K, V);
			K = hmacSha256(K, V.concat([0x01]).concat(xOctets).concat(h1Octets));
			V = hmacSha256(K, V);

			var G = ecparams.getG();
			for (var attempt = 0; attempt < 256; attempt++) {
				V = hmacSha256(K, V);
				var k = BigInteger.fromByteArrayUnsigned(V);
				if (k.compareTo(BigInteger.ONE) >= 0 && k.compareTo(CURVE_N) < 0) {
					var Q = G.multiply(k);
					var r = Q.getX().toBigInteger().mod(CURVE_N);
					if (r.compareTo(BigInteger.ZERO) > 0) {
						var s = k.modInverse(CURVE_N).multiply(e.add(d.multiply(r))).mod(CURVE_N);
						if (s.compareTo(BigInteger.ZERO) > 0) {
							// BIP62 / BIP146 Low-S
							if (s.compareTo(HALF_N) > 0) {
								s = CURVE_N.subtract(s);
							}
							if (s.compareTo(BigInteger.ONE) < 0 || s.compareTo(HALF_N) > 0) {
								throw createError("SIGN_VERIFY_FAILED");
							}
							// 签名自校验，防止任何异常结果被广播
							if (!Bitcoin.ECDSA.verifyRaw(e, r, s, keyInfo.pubPoint)) {
								throw createError("SIGN_VERIFY_FAILED");
							}
							return {
								r: r,
								s: s,
								der: encodeStrictDer(r, s)
							};
						}
					}
				}
				K = hmacSha256(K, V.concat([0x00]));
				V = hmacSha256(K, V);
			}
			throw createError("SIGN_NONCE_EXHAUSTED");
		} finally {
			wipeBytes(xOctets);
			wipeBytes(h1Octets);
			wipeBytes(K);
			wipeBytes(V);
		}
	}

	function buildP2PKHScript(pubKeyHash) {
		return [0x76, 0xa9, 0x14].concat(pubKeyHash).concat([0x88, 0xac]);
	}

	function serializeOutput(valueSats, scriptPubKey) {
		return writeUint64LE(valueSats)
			.concat(writeVarInt(scriptPubKey.length))
			.concat(scriptPubKey);
	}

	function computeLegacySighash(version, inputs, outputs, inputIndex, prevScriptPubKey, locktime) {
		var preimage = writeUint32LE(version).concat(writeVarInt(inputs.length));
		for (var i = 0; i < inputs.length; i++) {
			var inp = inputs[i];
			preimage = preimage
				.concat(inp.txidLe)
				.concat(writeUint32LE(inp.vout));
			if (i === inputIndex) {
				preimage = preimage
					.concat(writeVarInt(prevScriptPubKey.length))
					.concat(prevScriptPubKey);
			} else {
				preimage.push(0x00);
			}
			preimage = preimage.concat(writeUint32LE(inp.sequence));
		}
		preimage = preimage.concat(writeVarInt(outputs.length));
		for (var j = 0; j < outputs.length; j++) {
			preimage = preimage.concat(serializeOutput(outputs[j].valueSats, outputs[j].scriptPubKey));
		}
		preimage = preimage
			.concat(writeUint32LE(locktime))
			.concat(writeUint32LE(SIGHASH_ALL));
		return dsha256(preimage);
	}

	function computeBip143Prehashes(inputs, outputs) {
		var prevoutsBuf = [];
		var seqBuf = [];
		for (var i = 0; i < inputs.length; i++) {
			prevoutsBuf = prevoutsBuf.concat(inputs[i].txidLe).concat(writeUint32LE(inputs[i].vout));
			seqBuf = seqBuf.concat(writeUint32LE(inputs[i].sequence));
		}
		var outputsBuf = [];
		for (var j = 0; j < outputs.length; j++) {
			outputsBuf = outputsBuf.concat(serializeOutput(outputs[j].valueSats, outputs[j].scriptPubKey));
		}
		return {
			hashPrevouts: dsha256(prevoutsBuf),
			hashSequence: dsha256(seqBuf),
			hashOutputs: dsha256(outputsBuf)
		};
	}

	function computeSegWitV0Sighash(version, prehashes, input, pubKeyHash, locktime) {
		var scriptCode = buildP2PKHScript(pubKeyHash); // 25 bytes
		var preimage = writeUint32LE(version)
			.concat(prehashes.hashPrevouts)
			.concat(prehashes.hashSequence)
			.concat(input.txidLe)
			.concat(writeUint32LE(input.vout))
			.concat(writeVarInt(scriptCode.length))
			.concat(scriptCode)
			.concat(writeUint64LE(input.valueSats))
			.concat(writeUint32LE(input.sequence))
			.concat(prehashes.hashOutputs)
			.concat(writeUint32LE(locktime))
			.concat(writeUint32LE(SIGHASH_ALL));
		return dsha256(preimage);
	}

	// 估算交易虚拟字节数 (vBytes)
	function estimateVsize(inputs, outputs, compressed) {
		var inList = inputs || [];
		var outList = outputs || [];
		var hasSegwit = false;
		var weight = 10 * 4; // version(4) + vin_varint(1) + vout_varint(1) + locktime(4)
		for (var i = 0; i < inList.length; i++) {
			var st = (inList[i].scriptType || "p2wpkh").toLowerCase();
			if (st === "p2wpkh") {
				hasSegwit = true;
				// Base: 32+4+1+4 = 41B (164 WU); Witness: 1 + (1+72) + (1+33) = 108 WU => 272 WU = 68 vB
				weight += 272;
			} else {
				// P2PKH: compressed ~148B (592 WU), uncompressed ~180B (720 WU)
				weight += (compressed === false ? 180 : 148) * 4;
			}
		}
		if (hasSegwit) {
			weight += 2; // segwit marker + flag (2 WU)
		}
		for (var j = 0; j < outList.length; j++) {
			var oType = (outList[j].type || "P2WPKH").toUpperCase();
			var outBytes = 31;
			if (oType === "P2PKH") outBytes = 34;
			else if (oType === "P2SH") outBytes = 32;
			else if (oType === "P2WSH" || oType === "P2TR") outBytes = 43;
			weight += outBytes * 4;
		}
		return Math.ceil(weight / 4);
	}

	/**
	 * 构造并离线签名交易
	 * @param {object} params
	 *   - wif {string} WIF 私钥
	 *   - isTestnet {boolean} 是否测试网
	 *   - inputs {Array<{txid: string, vout: number, valueSats: number, scriptType: "p2wpkh"|"p2pkh", sequence?: number}>}
	 *   - outputs {Array<{address: string, valueSats: number}>}
	 *   - rbf {boolean} 是否启用 RBF (默认 true)
	 *   - locktime {number} 锁定时间 (默认 0)
	 */
	function signTransaction(params) {
		var isTestnet = !!params.isTestnet;
		var keyInfo = parseWif(params.wif, isTestnet);
		try {
			var version = (typeof params.version === "number" && params.version >= 1) ? (params.version >>> 0) : DEFAULT_VERSION;
			var locktime = (typeof params.locktime === "number" && params.locktime >= 0) ? (params.locktime >>> 0) : 0;
			var defaultSeq = (params.rbf === false) ? SEQ_FINAL : SEQ_RBF;

			if (!params.inputs || !params.inputs.length) {
				throw createError("NO_INPUTS");
			}
			if (!params.outputs || !params.outputs.length) {
				throw createError("NO_OUTPUTS");
			}

			var normInputs = [];
			var seenOutpoints = Object.create(null);
			var totalInputSats = 0;
			var hasSegWitInput = false;

			for (var i = 0; i < params.inputs.length; i++) {
				var rawIn = params.inputs[i];
				var txidClean = String(rawIn.txid || "").trim().toLowerCase();
				if (!/^[0-9a-f]{64}$/.test(txidClean)) {
					throw createError("INVALID_TXID", String(i + 1));
				}
				var voutNum = parseStrictUint(rawIn.vout, 0xffffffff);
				if (voutNum === null) {
					throw createError("INVALID_VOUT", String(i + 1));
				}
				var outpointKey = txidClean + ":" + voutNum;
				if (seenOutpoints[outpointKey]) {
					throw createError("DUPLICATE_OUTPOINT", String(i + 1));
				}
				seenOutpoints[outpointKey] = true;

				var valueSats = parseStrictUint(rawIn.valueSats, MAX_SATOSHIS);
				if (valueSats === null || valueSats <= 0) {
					throw createError("INVALID_INPUT_AMOUNT", String(i + 1));
				}

				var scriptType = String(rawIn.scriptType || (keyInfo.compressed ? "p2wpkh" : "p2pkh")).toLowerCase();
				if (scriptType !== "p2wpkh" && scriptType !== "p2pkh") {
					throw createError("INVALID_SCRIPT_TYPE", String(i + 1));
				}
				if (scriptType === "p2wpkh" && !keyInfo.compressed) {
					throw createError("SEGWIT_REQUIRES_COMPRESSED");
				}
				if (scriptType === "p2wpkh") {
					hasSegWitInput = true;
				}

				totalInputSats += valueSats;
				if (totalInputSats > MAX_SATOSHIS) {
					throw createError("AMOUNT_OVERFLOW");
				}

				normInputs.push({
					txid: txidClean,
					txidLe: reverseBytes(hexToBytes(txidClean)),
					vout: voutNum >>> 0,
					valueSats: valueSats,
					scriptType: scriptType,
					sequence: (typeof rawIn.sequence === "number") ? (rawIn.sequence >>> 0) : defaultSeq,
					scriptSig: [],
					witness: []
				});
			}

			var normOutputs = [];
			var totalOutputSats = 0;

			for (var j = 0; j < params.outputs.length; j++) {
				var rawOut = params.outputs[j];
				var decodedAddr = addressToScriptPubKey(rawOut.address, isTestnet);
				var outSats = parseStrictUint(rawOut.valueSats, MAX_SATOSHIS);
				if (outSats === null || outSats <= 0) {
					throw createError("INVALID_OUTPUT_AMOUNT", String(j + 1));
				}
				totalOutputSats += outSats;
				if (totalOutputSats > MAX_SATOSHIS) {
					throw createError("AMOUNT_OVERFLOW");
				}
				normOutputs.push({
					address: String(rawOut.address).trim(),
					type: decodedAddr.type,
					scriptPubKey: decodedAddr.scriptPubKey,
					dustLimit: decodedAddr.dustLimit,
					valueSats: outSats
				});
			}

			if (totalOutputSats > totalInputSats) {
				throw createError("INSUFFICIENT_FUNDS");
			}

			var feeSats = totalInputSats - totalOutputSats;
			var prevP2pkhScript = buildP2PKHScript(keyInfo.pubKeyHash);
			var bip143Prehashes = hasSegWitInput ? computeBip143Prehashes(normInputs, normOutputs) : null;

			for (var k = 0; k < normInputs.length; k++) {
				var inp = normInputs[k];
				if (inp.scriptType === "p2wpkh") {
					var segHash = computeSegWitV0Sighash(version, bip143Prehashes, inp, keyInfo.pubKeyHash, locktime);
					var segSig = signRfc6979(segHash, keyInfo);
					var segSigWithHashType = segSig.der.concat([SIGHASH_ALL]);
					inp.scriptSig = [];
					inp.witness = [segSigWithHashType, keyInfo.pubKeyBytes.slice(0)];
				} else {
					var legHash = computeLegacySighash(version, normInputs, normOutputs, k, prevP2pkhScript, locktime);
					var legSig = signRfc6979(legHash, keyInfo);
					var legSigWithHashType = legSig.der.concat([SIGHASH_ALL]);
					inp.scriptSig = pushData(legSigWithHashType).concat(pushData(keyInfo.pubKeyBytes));
					inp.witness = [];
				}
			}

			// 1. 序列化不含 witness 的基础交易（用于计算 TXID 及纯 Legacy 广播字节）
			var baseBytes = writeUint32LE(version).concat(writeVarInt(normInputs.length));
			for (var m = 0; m < normInputs.length; m++) {
				var mi = normInputs[m];
				baseBytes = baseBytes
					.concat(mi.txidLe)
					.concat(writeUint32LE(mi.vout))
					.concat(writeVarInt(mi.scriptSig.length))
					.concat(mi.scriptSig)
					.concat(writeUint32LE(mi.sequence));
			}
			baseBytes = baseBytes.concat(writeVarInt(normOutputs.length));
			for (var o = 0; o < normOutputs.length; o++) {
				baseBytes = baseBytes.concat(serializeOutput(normOutputs[o].valueSats, normOutputs[o].scriptPubKey));
			}
			baseBytes = baseBytes.concat(writeUint32LE(locktime));

			var txid = bytesToHex(reverseBytes(dsha256(baseBytes)));
			var rawBytes;
			var wtxid;

			if (hasSegWitInput) {
				rawBytes = writeUint32LE(version)
					.concat([0x00, 0x01]) // BIP141 marker + flag
					.concat(writeVarInt(normInputs.length));
				for (var sIdx = 0; sIdx < normInputs.length; sIdx++) {
					var si = normInputs[sIdx];
					rawBytes = rawBytes
						.concat(si.txidLe)
						.concat(writeUint32LE(si.vout))
						.concat(writeVarInt(si.scriptSig.length))
						.concat(si.scriptSig)
						.concat(writeUint32LE(si.sequence));
				}
				rawBytes = rawBytes.concat(writeVarInt(normOutputs.length));
				for (var oIdx = 0; oIdx < normOutputs.length; oIdx++) {
					rawBytes = rawBytes.concat(serializeOutput(normOutputs[oIdx].valueSats, normOutputs[oIdx].scriptPubKey));
				}
				for (var wIdx = 0; wIdx < normInputs.length; wIdx++) {
					var wit = normInputs[wIdx].witness;
					rawBytes = rawBytes.concat(writeVarInt(wit.length));
					for (var wi = 0; wi < wit.length; wi++) {
						rawBytes = rawBytes.concat(writeVarInt(wit[wi].length)).concat(wit[wi]);
					}
				}
				rawBytes = rawBytes.concat(writeUint32LE(locktime));
				wtxid = bytesToHex(reverseBytes(dsha256(rawBytes)));
			} else {
				rawBytes = baseBytes;
				wtxid = txid;
			}

			var rawHex = bytesToHex(rawBytes);

			// 签后序列化往返自校验：确保每笔输出地址与金额均精确无误写入最终字节流
			var roundTrip = inspectRawTx(rawHex, isTestnet);
			if (
				roundTrip.txid !== txid ||
				roundTrip.inputCount !== normInputs.length ||
				roundTrip.outputCount !== normOutputs.length ||
				roundTrip.totalOutputSats !== totalOutputSats
			) {
				throw createError("SIGN_VERIFY_FAILED");
			}
			for (var rIdx = 0; rIdx < normOutputs.length; rIdx++) {
				var rtOut = roundTrip.outputs[rIdx];
				var expOut = normOutputs[rIdx];
				if (rtOut.valueSats !== expOut.valueSats || normalizeAddress(rtOut.address) !== normalizeAddress(expOut.address)) {
					throw createError("SIGN_VERIFY_FAILED");
				}
			}

			var size = rawBytes.length;
			var baseSize = baseBytes.length;
			var weight = baseSize * 3 + size;
			var vsize = Math.ceil(weight / 4);
			var feeRate = vsize > 0 ? Math.round((feeSats / vsize) * 100) / 100 : 0;

			return {
				rawHex: rawHex,
				txid: txid,
				wtxid: wtxid,
				isSegWit: hasSegWitInput,
				version: version,
				locktime: locktime,
				size: size,
				baseSize: baseSize,
				weight: weight,
				vsize: vsize,
				totalInputSats: totalInputSats,
				totalOutputSats: totalOutputSats,
				feeSats: feeSats,
				feeRate: feeRate,
				keyInfo: {
					compressed: keyInfo.compressed,
					p2pkhAddress: keyInfo.p2pkhAddress,
					p2wpkhAddress: keyInfo.p2wpkhAddress
				},
				outputs: normOutputs
			};
		} finally {
			wipeBytes(keyInfo.privBytes);
			keyInfo.privBigInt = null;
			keyInfo.wif = "";
		}
	}

	// 将 scriptPubKey 反解为当前目标网络的地址与类型（用于广播前二次核对收款去向）
	function scriptPubKeyToAddress(script, isTestnet) {
		var test = !!isTestnet;
		if (!script || !script.length) {
			return { type: "UNKNOWN", address: "" };
		}
		// P2WPKH: OP_0 PUSH20 <20B>
		if (script.length === 22 && script[0] === 0x00 && script[1] === 0x14 && global.Bech32) {
			return {
				type: "P2WPKH",
				address: global.Bech32.encodeSegWitAddress(test ? "tb" : "bc", 0, script.slice(2, 22))
			};
		}
		// P2WSH: OP_0 PUSH32 <32B>
		if (script.length === 34 && script[0] === 0x00 && script[1] === 0x20 && global.Bech32) {
			return {
				type: "P2WSH",
				address: global.Bech32.encodeSegWitAddress(test ? "tb" : "bc", 0, script.slice(2, 34))
			};
		}
		// P2TR: OP_1 PUSH32 <32B>
		if (script.length === 34 && script[0] === 0x51 && script[1] === 0x20 && global.Bech32) {
			return {
				type: "P2TR",
				address: global.Bech32.encodeSegWitAddress(test ? "tb" : "bc", 1, script.slice(2, 34))
			};
		}
		// P2PKH: OP_DUP OP_HASH160 PUSH20 <20B> OP_EQUALVERIFY OP_CHECKSIG
		if (script.length === 25 && script[0] === 0x76 && script[1] === 0xa9 && script[2] === 0x14 && script[23] === 0x88 && script[24] === 0xac) {
			var p2pkhPayload = [test ? 0x6f : 0x00].concat(script.slice(3, 23));
			var p2pkhCheck = dsha256(p2pkhPayload).slice(0, 4);
			return {
				type: "P2PKH",
				address: Bitcoin.Base58.encode(p2pkhPayload.concat(p2pkhCheck))
			};
		}
		// P2SH: OP_HASH160 PUSH20 <20B> OP_EQUAL
		if (script.length === 23 && script[0] === 0xa9 && script[1] === 0x14 && script[22] === 0x87) {
			var p2shPayload = [test ? 0xc4 : 0x05].concat(script.slice(2, 22));
			var p2shCheck = dsha256(p2shPayload).slice(0, 4);
			return {
				type: "P2SH",
				address: Bitcoin.Base58.encode(p2shPayload.concat(p2shCheck))
			};
		}
		// OP_RETURN
		if (script[0] === 0x6a) {
			return { type: "OP_RETURN", address: "OP_RETURN" };
		}
		return { type: "UNKNOWN", address: "" };
	}

	function isPrintableAsciiBytes(bytes) {
		if (!bytes || !bytes.length) return false;
		for (var i = 0; i < bytes.length; i++) {
			if (bytes[i] < 0x20 || bytes[i] > 0x7e) return false;
		}
		return true;
	}

	function formatScriptSigHuman(scriptBytes) {
		if (!scriptBytes || scriptBytes.length === 0) return "";
		if (isPrintableAsciiBytes(scriptBytes)) {
			var s = "";
			for (var i = 0; i < scriptBytes.length; i++) s += String.fromCharCode(scriptBytes[i]);
			return s;
		}
		return "<signature placeholder: " + scriptBytes.length + " bytes>";
	}

	function formatWitnessItemHuman(itemBytes) {
		if (!itemBytes || itemBytes.length === 0) return "";
		if (isPrintableAsciiBytes(itemBytes)) {
			var s = "";
			for (var i = 0; i < itemBytes.length; i++) s += String.fromCharCode(itemBytes[i]);
			return s;
		}
		if ((itemBytes.length === 33 && (itemBytes[0] === 0x02 || itemBytes[0] === 0x03)) ||
			(itemBytes.length === 65 && itemBytes[0] === 0x04)) {
			return "<public key: " + itemBytes.length + " bytes>";
		}
		return "<signature placeholder: " + itemBytes.length + " bytes>";
	}

	function formatSequenceHex(seq) {
		var hex = (seq >>> 0).toString(16);
		while (hex.length < 8) hex = "0" + hex;
		return "0x" + hex;
	}

	// 内部全量字节流解析器：严格校验并提取输入/输出/见证/锁定时间/体积信息
	function parseRawTxDetailed(rawHex, isTestnet) {
		if (typeof rawHex !== "string" || rawHex.length > 800000) {
			throw createError("RAW_TX_INVALID");
		}
		var bytes = hexToBytes(rawHex);
		if (!bytes || bytes.length < 10) {
			throw createError("RAW_TX_INVALID");
		}
		var pos = 0;

		function ensure(n) {
			if (n < 0 || pos + n > bytes.length) throw createError("RAW_TX_TRUNCATED");
		}
		function readUint32LE() {
			ensure(4);
			var v = (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24)) >>> 0;
			pos += 4;
			return v;
		}
		function readUint64LE() {
			var lo = readUint32LE();
			var hi = readUint32LE();
			if (hi > 0x1fffff) {
				throw createError("RAW_TX_INVALID");
			}
			return hi * 0x100000000 + lo;
		}
		function readVarInt() {
			ensure(1);
			var first = bytes[pos++];
			if (first < 0xfd) return first;
			if (first === 0xfd) {
				ensure(2);
				var v16 = bytes[pos] | (bytes[pos + 1] << 8);
				pos += 2;
				if (v16 < 0xfd) throw createError("RAW_TX_INVALID");
				return v16;
			}
			if (first === 0xfe) {
				var v32 = readUint32LE();
				if (v32 <= 0xffff) throw createError("RAW_TX_INVALID");
				return v32;
			}
			var v64 = readUint64LE();
			if (v64 <= 0xffffffff) throw createError("RAW_TX_INVALID");
			return v64;
		}

		var version = readUint32LE();
		var isSegWit = false;
		ensure(2);
		if (bytes[pos] === 0x00 && bytes[pos + 1] === 0x01) {
			isSegWit = true;
			pos += 2;
		}

		var nonWitStart = pos;
		var vinCount = readVarInt();
		if (vinCount <= 0 || vinCount > 10000) throw createError("RAW_TX_INVALID");
		var parsedInputs = [];
		for (var i = 0; i < vinCount; i++) {
			ensure(36);
			var prevTxidBytes = bytes.slice(pos, pos + 32);
			pos += 32;
			var prevVout = readUint32LE();
			var scriptLen = readVarInt();
			if (scriptLen > 100000) throw createError("RAW_TX_INVALID");
			ensure(scriptLen + 4);
			var scriptSigBytes = bytes.slice(pos, pos + scriptLen);
			pos += scriptLen;
			var sequence = readUint32LE();
			parsedInputs.push({
				index: i,
				txid: bytesToHex(reverseBytes(prevTxidBytes)),
				vout: prevVout,
				scriptSigBytes: scriptSigBytes,
				sequence: sequence,
				witnessItems: []
			});
		}

		var voutCount = readVarInt();
		if (voutCount <= 0 || voutCount > 10000) throw createError("RAW_TX_INVALID");
		var totalOutputSats = 0;
		var parsedOutputs = [];
		for (var j = 0; j < voutCount; j++) {
			var val = readUint64LE();
			if (val > MAX_SATOSHIS) throw createError("RAW_TX_INVALID");
			totalOutputSats += val;
			if (totalOutputSats > MAX_SATOSHIS) throw createError("RAW_TX_INVALID");
			var pkLen = readVarInt();
			if (pkLen > 100000) throw createError("RAW_TX_INVALID");
			ensure(pkLen);
			var pkScript = bytes.slice(pos, pos + pkLen);
			pos += pkLen;
			var decodedOut = scriptPubKeyToAddress(pkScript, isTestnet);
			parsedOutputs.push({
				index: j,
				valueSats: val,
				type: decodedOut.type,
				address: decodedOut.address,
				scriptPubKeyHex: bytesToHex(pkScript)
			});
		}
		var nonWitEnd = pos;

		if (isSegWit) {
			var hasAnyWitness = false;
			for (var w = 0; w < vinCount; w++) {
				var itemCount = readVarInt();
				if (itemCount > 10000) throw createError("RAW_TX_INVALID");
				if (itemCount > 0) hasAnyWitness = true;
				var items = [];
				for (var wi = 0; wi < itemCount; wi++) {
					var itemLen = readVarInt();
					if (itemLen > 100000) throw createError("RAW_TX_INVALID");
					ensure(itemLen);
					items.push(bytes.slice(pos, pos + itemLen));
					pos += itemLen;
				}
				parsedInputs[w].witnessItems = items;
			}
			if (!hasAnyWitness) throw createError("RAW_TX_INVALID");
		}

		var locktime = readUint32LE();
		if (pos !== bytes.length) {
			throw createError("RAW_TX_TRAILING_BYTES");
		}

		var baseBytes = bytes.slice(0, 4).concat(bytes.slice(nonWitStart, nonWitEnd)).concat(bytes.slice(bytes.length - 4));
		var txid = bytesToHex(reverseBytes(dsha256(baseBytes)));
		var wtxid = isSegWit ? bytesToHex(reverseBytes(dsha256(bytes))) : txid;
		var size = bytes.length;
		var weight = baseBytes.length * 3 + size;
		var vsize = Math.ceil(weight / 4);

		return {
			txid: txid,
			wtxid: wtxid,
			version: version,
			isSegWit: isSegWit,
			isTestnet: !!isTestnet,
			inputs: parsedInputs,
			outputs: parsedOutputs,
			inputCount: vinCount,
			outputCount: voutCount,
			totalOutputSats: totalOutputSats,
			locktime: locktime,
			size: size,
			weight: weight,
			vsize: vsize
		};
	}

	// 离线解析任意原始交易 Hex（用于广播前二次核对 TXID / 输入输出数量 / 各收款地址与金额 / 体积）
	function inspectRawTx(rawHex, isTestnet) {
		var d = parseRawTxDetailed(rawHex, isTestnet);
		return {
			txid: d.txid,
			version: d.version,
			isSegWit: d.isSegWit,
			inputCount: d.inputCount,
			outputCount: d.outputCount,
			totalOutputSats: d.totalOutputSats,
			outputs: d.outputs.map(function (o) {
				return {
					valueSats: o.valueSats,
					type: o.type,
					address: o.address
				};
			}),
			locktime: d.locktime,
			size: d.size,
			vsize: d.vsize
		};
	}

	// 将原始交易数据 (Raw TX Hex) 解析为人类可读的结构化 JSON 对象（非可读签名自动使用占位符）
	function decodeRawTxToHumanJson(rawHex, isTestnet) {
		var d = parseRawTxDetailed(rawHex, isTestnet);
		var humanInputs = d.inputs.map(function (inp) {
			var obj = {
				index: inp.index,
				txid: inp.txid,
				vout: inp.vout,
				scriptSig: formatScriptSigHuman(inp.scriptSigBytes)
			};
			if (d.isSegWit) {
				obj.witness = inp.witnessItems.map(formatWitnessItemHuman);
			}
			obj.sequence = formatSequenceHex(inp.sequence);
			obj.rbf = inp.sequence < 0xfffffffe;
			return obj;
		});

		var humanOutputs = d.outputs.map(function (out) {
			var obj = {
				index: out.index,
				address: out.address || ("[" + out.type + "]"),
				type: out.type,
				valueBtc: formatSatsToBtc(out.valueSats),
				valueSats: out.valueSats
			};
			if (out.type === "UNKNOWN" || out.type === "OP_RETURN") {
				obj.scriptPubKeyHex = out.scriptPubKeyHex;
			}
			return obj;
		});

		var result = {
			txid: d.txid
		};
		if (d.isSegWit) {
			result.wtxid = d.wtxid;
		}
		result.version = d.version;
		result.network = d.isTestnet ? "testnet" : "mainnet";
		result.isSegWit = d.isSegWit;
		result.size = d.size;
		result.vsize = d.vsize;
		result.weight = d.weight;
		result.locktime = d.locktime;
		result.inputs = humanInputs;
		result.outputs = humanOutputs;
		result.totalOutputBtc = formatSatsToBtc(d.totalOutputSats);
		result.totalOutputSats = d.totalOutputSats;
		return result;
	}

	// 判断观察地址所属的脑钱包花费类型（仅支持 P2WPKH / P2PKH）
	function detectSpendAddressType(address, isTestnet) {
		var info = addressToScriptPubKey(address, isTestnet);
		if (info.type === "P2WPKH") return "p2wpkh";
		if (info.type === "P2PKH") return "p2pkh";
		throw createError("WATCH_ADDRESS_UNSUPPORTED_TYPE", info.type);
	}

	// 打包待签名账单 JSON（纯公开数据，不含任何私钥或口令，便于二维码/文本跨设备传递）
	function createUnsignedBill(params) {
		var isTestnet = !!params.isTestnet;
		if (!params.inputs || !params.inputs.length) {
			throw createError("NO_INPUTS");
		}
		if (params.inputs.length > MAX_BILL_INPUTS) {
			throw createError("BILL_TOO_MANY_INPUTS", String(params.inputs.length));
		}
		if (!params.outputs || !params.outputs.length) {
			throw createError("NO_OUTPUTS");
		}
		if (params.outputs.length > MAX_BILL_OUTPUTS) {
			throw createError("BILL_TOO_MANY_OUTPUTS", String(params.outputs.length));
		}

		var cleanInputs = [];
		var seenOutpoints = Object.create(null);
		var totalInputSats = 0;
		for (var i = 0; i < params.inputs.length; i++) {
			var inp = params.inputs[i];
			if (!inp || typeof inp !== "object") {
				throw createError("BILL_UNSUPPORTED_FORMAT");
			}
			var txidClean = String(inp.txid || "").trim().toLowerCase();
			if (!/^[0-9a-f]{64}$/.test(txidClean)) {
				throw createError("INVALID_TXID", String(i + 1));
			}
			var voutNum = parseStrictUint(inp.vout, 0xffffffff);
			if (voutNum === null) {
				throw createError("INVALID_VOUT", String(i + 1));
			}
			var key = txidClean + ":" + voutNum;
			if (seenOutpoints[key]) {
				throw createError("DUPLICATE_OUTPOINT", String(i + 1));
			}
			seenOutpoints[key] = true;

			var sats = parseStrictUint(inp.valueSats !== undefined ? inp.valueSats : inp.sats, MAX_SATOSHIS);
			if (sats === null || sats <= 0) {
				throw createError("INVALID_INPUT_AMOUNT", String(i + 1));
			}
			var st = String(inp.scriptType || inp.type || "p2wpkh").toLowerCase();
			if (st !== "p2wpkh" && st !== "p2pkh") {
				throw createError("INVALID_SCRIPT_TYPE", String(i + 1));
			}
			totalInputSats += sats;
			if (totalInputSats > MAX_SATOSHIS) {
				throw createError("AMOUNT_OVERFLOW");
			}
			cleanInputs.push({
				txid: txidClean,
				vout: voutNum >>> 0,
				sats: sats,
				type: st
			});
		}

		var cleanOutputs = [];
		var decodedOutputs = [];
		var totalOutputSats = 0;
		for (var j = 0; j < params.outputs.length; j++) {
			var out = params.outputs[j];
			if (!out || typeof out !== "object") {
				throw createError("BILL_UNSUPPORTED_FORMAT");
			}
			var addr = normalizeAddress(out.address !== undefined ? out.address : (out.addr || ""));
			var decoded = addressToScriptPubKey(addr, isTestnet);
			var oSats = parseStrictUint(out.valueSats !== undefined ? out.valueSats : out.sats, MAX_SATOSHIS);
			if (oSats === null || oSats <= 0) {
				throw createError("INVALID_OUTPUT_AMOUNT", String(j + 1));
			}
			totalOutputSats += oSats;
			if (totalOutputSats > MAX_SATOSHIS) {
				throw createError("AMOUNT_OVERFLOW");
			}
			cleanOutputs.push({ addr: addr, sats: oSats });
			decodedOutputs.push({ address: addr, valueSats: oSats, type: decoded.type, dustLimit: decoded.dustLimit });
		}

		if (totalOutputSats > totalInputSats) {
			throw createError("INSUFFICIENT_FUNDS");
		}

		var VALID_TEST_CHAINS = { testnet4: true, mutinynet: true, testnet3: true, signet: true };
		var billChain = "";
		if (params.chain !== undefined && params.chain !== null && String(params.chain).trim() !== "") {
			billChain = String(params.chain).trim().toLowerCase();
			if (!isTestnet) {
				if (billChain !== "mainnet") {
					throw createError(VALID_TEST_CHAINS[billChain] ? "BILL_NETWORK_MISMATCH" : "BILL_UNSUPPORTED_CHAIN", billChain);
				}
			} else if (!VALID_TEST_CHAINS[billChain]) {
				throw createError(billChain === "mainnet" ? "BILL_NETWORK_MISMATCH" : "BILL_UNSUPPORTED_CHAIN", billChain);
			}
		}

		var data = {
			v: 1,
			t: "bbw-tx",
			net: isTestnet ? "test" : "main",
			rbf: params.rbf !== false,
			"in": cleanInputs,
			out: cleanOutputs
		};
		if (billChain) {
			data.chain = billChain;
		} else if (!isTestnet) {
			data.chain = "mainnet";
		}
		if (params.fromAddress && String(params.fromAddress).trim()) {
			var cleanFrom = normalizeAddress(params.fromAddress);
			// 校验账单来源地址必须与账单所属网络严格一致，且其地址脚本类型必须与每一笔输入一致
			var expectedFromType = detectSpendAddressType(cleanFrom, isTestnet);
			for (var cIdx = 0; cIdx < cleanInputs.length; cIdx++) {
				if (cleanInputs[cIdx].type !== expectedFromType) {
					throw createError("BILL_SCRIPT_MISMATCH", cleanFrom);
				}
			}
			data.from = cleanFrom;
		}

		// 仅凭公开地址无法判断 P2PKH 公钥是否压缩，故默认按非压缩上限（180 vB/in）保守估算，防止 1 sat/vB 时实际费率跌破节点转发门槛；P2WPKH 不受该参数影响
		var vsize = estimateVsize(
			cleanInputs.map(function (x) { return { scriptType: x.type }; }),
			decodedOutputs,
			false
		);
		var feeSats = totalInputSats - totalOutputSats;
		var feeRate = vsize > 0 ? Math.round((feeSats / vsize) * 10) / 10 : 0;

		return {
			json: JSON.stringify(data),
			data: data,
			totalInputSats: totalInputSats,
			totalOutputSats: totalOutputSats,
			feeSats: feeSats,
			vsize: vsize,
			feeRate: feeRate
		};
	}

	// 解析并严格校验从联网端导入的待签名账单 JSON
	function parseUnsignedBill(jsonStr, expectedIsTestnet, expectedChain) {
		var raw = String(jsonStr || "").trim();
		if (!raw) {
			throw createError("BILL_EMPTY");
		}
		if (raw.length > MAX_BILL_JSON_CHARS) {
			throw createError("BILL_TOO_LARGE", String(raw.length));
		}
		var obj;
		try {
			obj = JSON.parse(raw);
		} catch (e) {
			throw createError("BILL_INVALID_JSON");
		}
		if (!obj || typeof obj !== "object" || obj.t !== "bbw-tx" || obj.v !== 1) {
			throw createError("BILL_UNSUPPORTED_FORMAT");
		}
		var billIsTestnet = (obj.net === "test");
		if (obj.net !== "main" && obj.net !== "test") {
			throw createError("BILL_UNSUPPORTED_FORMAT");
		}
		if (expectedIsTestnet !== undefined && billIsTestnet !== !!expectedIsTestnet) {
			throw createError("BILL_NETWORK_MISMATCH");
		}
		var parsedChain = obj.chain ? String(obj.chain).trim().toLowerCase() : "";
		if (expectedChain && parsedChain && parsedChain !== String(expectedChain).trim().toLowerCase()) {
			throw createError("BILL_CHAIN_MISMATCH", parsedChain);
		}
		if (!Array.isArray(obj["in"])) {
			throw createError("BILL_UNSUPPORTED_FORMAT");
		}
		if (obj["in"].length === 0) {
			throw createError("NO_INPUTS");
		}
		if (!Array.isArray(obj.out)) {
			throw createError("BILL_UNSUPPORTED_FORMAT");
		}
		if (obj.out.length === 0) {
			throw createError("NO_OUTPUTS");
		}

		// 复用 createUnsignedBill 的严格字段校验逻辑
		var validated = createUnsignedBill({
			isTestnet: billIsTestnet,
			chain: parsedChain,
			fromAddress: obj.from || "",
			rbf: obj.rbf !== false,
			inputs: obj["in"],
			outputs: obj.out
		});

		return {
			isTestnet: billIsTestnet,
			chain: validated.data.chain || "",
			fromAddress: validated.data.from || "",
			rbf: obj.rbf !== false,
			inputs: validated.data["in"].map(function (x) {
				return { txid: x.txid, vout: x.vout, valueSats: x.sats, scriptType: x.type };
			}),
			outputs: validated.data.out.map(function (o) {
				var dec = addressToScriptPubKey(o.addr, billIsTestnet);
				return { address: o.addr, valueSats: o.sats, type: dec.type, dustLimit: dec.dustLimit };
			}),
			totalInputSats: validated.totalInputSats,
			totalOutputSats: validated.totalOutputSats,
			feeSats: validated.feeSats,
			vsize: validated.vsize,
			feeRate: validated.feeRate
		};
	}

	global.TxSigner = {
		MAX_SATOSHIS: MAX_SATOSHIS,
		MAX_BILL_INPUTS: MAX_BILL_INPUTS,
		MAX_BILL_OUTPUTS: MAX_BILL_OUTPUTS,
		MAX_BILL_JSON_CHARS: MAX_BILL_JSON_CHARS,
		hexToBytes: hexToBytes,
		bytesToHex: bytesToHex,
		parseAmountToSats: parseAmountToSats,
		formatSatsToBtc: formatSatsToBtc,
		parseWif: parseWif,
		inspectWif: inspectWif,
		looksLikeWif: looksLikeWif,
		normalizeAddress: normalizeAddress,
		addressToScriptPubKey: addressToScriptPubKey,
		scriptPubKeyToAddress: scriptPubKeyToAddress,
		detectSpendAddressType: detectSpendAddressType,
		signRfc6979: signRfc6979,
		estimateVsize: estimateVsize,
		signTransaction: signTransaction,
		inspectRawTx: inspectRawTx,
		decodeRawTxToHumanJson: decodeRawTxToHumanJson,
		createUnsignedBill: createUnsignedBill,
		parseUnsignedBill: parseUnsignedBill
	};
})(window);
