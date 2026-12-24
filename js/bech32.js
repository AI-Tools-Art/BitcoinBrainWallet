/**
 * BIP173 / BIP350 Bech32 & Bech32m 编码/解码模块
 * 支持 P2WPKH / P2WSH (v0 Bech32) 及 Taproot P2TR (v1 Bech32m) 隔离见证地址
 */
(function (global) {
	var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
	var GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
	var BECH32_CONST = 1;
	var BECH32M_CONST = 0x2bc830a3;

	function polymod(values) {
		var chk = 1;
		for (var p = 0; p < values.length; ++p) {
			var top = chk >>> 25;
			chk = ((chk & 0x1ffffff) << 5) ^ values[p];
			for (var i = 0; i < 5; ++i) {
				if ((top >>> i) & 1) {
					chk ^= GENERATOR[i];
				}
			}
		}
		return chk;
	}

	function hrpExpand(hrp) {
		var ret = [];
		for (var p = 0; p < hrp.length; ++p) {
			ret.push(hrp.charCodeAt(p) >> 5);
		}
		ret.push(0);
		for (var p = 0; p < hrp.length; ++p) {
			ret.push(hrp.charCodeAt(p) & 31);
		}
		return ret;
	}

	function verifyChecksumSpec(hrp, data) {
		var check = polymod(hrpExpand(hrp).concat(data));
		if (check === BECH32_CONST) return "bech32";
		if (check === BECH32M_CONST) return "bech32m";
		return null;
	}

	function createChecksum(hrp, data, spec) {
		var targetConst = (spec === "bech32m") ? BECH32M_CONST : BECH32_CONST;
		var values = hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0]);
		var mod = polymod(values) ^ targetConst;
		var ret = [];
		for (var p = 0; p < 6; ++p) {
			ret.push((mod >>> (5 * (5 - p))) & 31);
		}
		return ret;
	}

	function encode(hrp, data, spec) {
		var combined = data.concat(createChecksum(hrp, data, spec || "bech32"));
		var ret = hrp + "1";
		for (var p = 0; p < combined.length; ++p) {
			ret += CHARSET.charAt(combined[p]);
		}
		return ret;
	}

	function decodeRaw(bechString) {
		if (typeof bechString !== "string") return null;
		var hasLower = false;
		var hasUpper = false;
		for (var p = 0; p < bechString.length; ++p) {
			var code = bechString.charCodeAt(p);
			if (code < 33 || code > 126) return null;
			if (code >= 97 && code <= 122) hasLower = true;
			if (code >= 65 && code <= 90) hasUpper = true;
		}
		if (hasLower && hasUpper) return null;

		var lower = bechString.toLowerCase();
		var pos = lower.lastIndexOf("1");
		if (pos < 1 || pos + 7 > lower.length || lower.length > 90) return null;

		var hrp = lower.substring(0, pos);
		var data = [];
		for (var i = pos + 1; i < lower.length; ++i) {
			var d = CHARSET.indexOf(lower.charAt(i));
			if (d === -1) return null;
			data.push(d);
		}
		var spec = verifyChecksumSpec(hrp, data);
		if (!spec) return null;
		return {
			hrp: hrp,
			data: data.slice(0, data.length - 6),
			spec: spec
		};
	}

	function decode(bechString) {
		var decoded = decodeRaw(bechString);
		if (!decoded || decoded.spec !== "bech32") return null;
		return {
			hrp: decoded.hrp,
			data: decoded.data
		};
	}

	function convertBits(data, fromBits, toBits, pad) {
		var acc = 0;
		var bits = 0;
		var ret = [];
		var maxv = (1 << toBits) - 1;
		for (var p = 0; p < data.length; ++p) {
			var value = data[p];
			if (value < 0 || (value >> fromBits) !== 0) {
				throw new Error("Invalid data value for convertBits");
			}
			acc = (acc << fromBits) | value;
			bits += fromBits;
			while (bits >= toBits) {
				bits -= toBits;
				ret.push((acc >> bits) & maxv);
			}
		}
		if (pad) {
			if (bits > 0) {
				ret.push((acc << (toBits - bits)) & maxv);
			}
		} else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv)) {
			throw new Error("Invalid padding in convertBits");
		}
		return ret;
	}

	/**
	 * 编码 SegWit v0 地址（P2WPKH: 20字节程序；P2WSH: 32字节程序）
	 * @param {string} hrp - 主网 "bc"，测试网 "tb"
	 * @param {number} witnessVersion - 隔离见证版本（0 使用 Bech32，1..16 使用 Bech32m）
	 * @param {number[]} witnessProgram - 字节数组
	 * @returns {string}
	 */
	function encodeSegWitAddress(hrp, witnessVersion, witnessProgram) {
		if (typeof hrp !== "string" || hrp.length < 1 || hrp.length > 83) {
			throw new Error("Invalid HRP");
		}
		if (witnessVersion < 0 || witnessVersion > 16 || Math.floor(witnessVersion) !== witnessVersion) {
			throw new Error("Invalid witness version");
		}
		if (!witnessProgram || witnessProgram.length < 2 || witnessProgram.length > 40) {
			throw new Error("Invalid witness program length");
		}
		if (witnessVersion === 0 && witnessProgram.length !== 20 && witnessProgram.length !== 32) {
			throw new Error("Invalid witness program length for v0: expected 20 or 32 bytes");
		}
		if (witnessVersion === 1 && witnessProgram.length !== 32) {
			throw new Error("Invalid witness program length for v1: expected 32 bytes");
		}
		var words = convertBits(witnessProgram, 8, 5, true);
		var spec = (witnessVersion === 0) ? "bech32" : "bech32m";
		return encode(hrp, [witnessVersion].concat(words), spec);
	}

	/**
	 * 解码 SegWit 地址（支持 BIP173 v0 Bech32 及 BIP350 v1..16 Bech32m，如 bc1q / bc1p）
	 * @param {string} expectedHrp - 主网 "bc"，测试网 "tb"
	 * @param {string} address
	 * @returns {{ hrp: string, version: number, program: number[] } | null}
	 */
	function decodeSegWitAddress(expectedHrp, address) {
		var decoded = decodeRaw(address);
		if (!decoded || decoded.hrp !== expectedHrp || decoded.data.length < 1) {
			return null;
		}
		var version = decoded.data[0];
		if (version < 0 || version > 16) return null;
		if (version === 0 && decoded.spec !== "bech32") return null;
		if (version > 0 && decoded.spec !== "bech32m") return null;

		var program;
		try {
			program = convertBits(decoded.data.slice(1), 5, 8, false);
		} catch (e) {
			return null;
		}
		if (program.length < 2 || program.length > 40) return null;
		if (version === 0 && program.length !== 20 && program.length !== 32) return null;
		if (version === 1 && program.length !== 32) return null;

		return {
			hrp: decoded.hrp,
			version: version,
			program: program
		};
	}

	global.Bech32 = {
		encode: encode,
		decode: decode,
		decodeRaw: decodeRaw,
		convertBits: convertBits,
		encodeSegWitAddress: encodeSegWitAddress,
		decodeSegWitAddress: decodeSegWitAddress
	};
})(window);
