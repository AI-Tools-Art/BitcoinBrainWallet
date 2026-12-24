/**
 * BIP173 Bech32 编码/解码模块（用于 P2WPKH / P2WSH 原生隔离见证地址）
 * 参考规范：https://github.com/bitcoin/bips/blob/master/bip-0173.mediawiki
 */
(function (global) {
	var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
	var GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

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

	function verifyChecksum(hrp, data) {
		return polymod(hrpExpand(hrp).concat(data)) === 1;
	}

	function createChecksum(hrp, data) {
		var values = hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0]);
		var mod = polymod(values) ^ 1;
		var ret = [];
		for (var p = 0; p < 6; ++p) {
			ret.push((mod >>> (5 * (5 - p))) & 31);
		}
		return ret;
	}

	function encode(hrp, data) {
		var combined = data.concat(createChecksum(hrp, data));
		var ret = hrp + "1";
		for (var p = 0; p < combined.length; ++p) {
			ret += CHARSET.charAt(combined[p]);
		}
		return ret;
	}

	function decode(bechString) {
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
		if (!verifyChecksum(hrp, data)) return null;
		return {
			hrp: hrp,
			data: data.slice(0, data.length - 6)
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
	 * @param {number} witnessVersion - 隔离见证版本（当前仅支持 0）
	 * @param {number[]} witnessProgram - 字节数组
	 * @returns {string}
	 */
	function encodeSegWitAddress(hrp, witnessVersion, witnessProgram) {
		if (witnessVersion !== 0) {
			throw new Error("Only witness version 0 (Bech32) is supported");
		}
		if (!witnessProgram || (witnessProgram.length !== 20 && witnessProgram.length !== 32)) {
			throw new Error("Invalid witness program length for v0: expected 20 or 32 bytes");
		}
		var words = convertBits(witnessProgram, 8, 5, true);
		return encode(hrp, [witnessVersion].concat(words));
	}

	global.Bech32 = {
		encode: encode,
		decode: decode,
		convertBits: convertBits,
		encodeSegWitAddress: encodeSegWitAddress
	};
})(window);
