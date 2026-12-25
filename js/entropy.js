/**
 * 比特币脑钱包口令实时熵值测算与可视化模块
 * 基于第一个口令输入框实时计算有效熵值（以私钥最高熵 256 bit / 2^256 为分母）
 * 纯本地零依赖计算，绝不在界面回显任何口令明文片段。
 */
(function (global) {
	var MAX_PRIVATE_KEY_BITS = 256;
	var MIN_PASSPHRASE_LENGTH = 25;

	function getActiveMinLength() {
		if (global.BrainWallet) {
			if (typeof global.BrainWallet.getMinPassphraseLength === "function") {
				return global.BrainWallet.getMinPassphraseLength();
			}
			if (global.BrainWallet.minPassphraseLength) {
				return global.BrainWallet.minPassphraseLength;
			}
		}
		return MIN_PASSPHRASE_LENGTH;
	}

	var KEYBOARD_ROWS = [
		"1234567890-=",
		"qwertyuiop[]\\",
		"asdfghjkl;'",
		"zxcvbnm,./",
		"!@#$%^&*()_+"
	];

	var NOTORIOUS_PHRASES = [
		"correct horse battery staple",
		"to be or not to be",
		"the quick brown fox",
		"satoshi nakamoto",
		"bitcoin brain wallet",
		"hello world",
		"lorem ipsum",
		"in god we trust",
		"i love you",
		"my secret passphrase",
		"chancellor on brink of second bailout for banks"
	];

	var WEAK_TOKENS = [
		"password",
		"passphrase",
		"brainwallet",
		"blockchain",
		"bitcoin",
		"satoshi",
		"ethereum",
		"wallet",
		"crypto",
		"secret",
		"qwerty",
		"asdfgh",
		"zxcvbn",
		"123456",
		"654321",
		"111111",
		"000000",
		"abcdef",
		"welcome",
		"letmein",
		"iloveyou",
		"admin"
	];

	var FALLBACK_STRINGS = {
		entropyTitle: "口令实时熵值",
		entropyLevelEmpty: "待输入",
		entropyLevelCritical: "极弱 · 极易秒破",
		entropyLevelWeak: "较弱 · 不安全",
		entropyLevelFair: "一般 · 仍有风险",
		entropyLevelGood: "较强 · 建议增强",
		entropyLevelStrong: "很强 · 安全级",
		entropyLevelMax: "极强 · 接近/达到私钥上限",
		entropyScale128: "128 (安全基准)",
		entropyScaleMax: "256 bit (私钥上限 2²⁵⁶)",
		entropyStatLen: "长度 {chars} 字符 ({bytes} 字节)",
		entropyStatUnique: "唯一 {unique}",
		entropyStatPool: "等效字符集 ≈{pool}",
		entropyStatPenalty: "弱模式扣减 -{penalty} bit",
		entropyStatCapped: "原始 ≈{raw} bit → 私钥上限 256",
		entropyHintEmpty: "基于上方第一个口令实时测算熵值，分母为比特币私钥上限 256 bit (2²⁵⁶)。",
		entropyHintTooShort: "当前不足最低长度 {min} 个字符（还差 {need} 个），请继续增加长度与随机性。",
		entropyHintCommon: "检测到常见弱口令/知名脑钱包短语，极易被自动碰撞脚本盗币，请立即更换为完全随机的组合！",
		entropyHintPatterns: "检测到重复字符或连续序列，已对有效熵进行保守扣减，建议打破规律并混用多种字符。",
		entropyHintLow: "当前安全余量偏低，建议提升至 128 bit 以上（增加随机长度并混用大小写、数字、符号或多语言字符）。",
		entropyHintStrong: "已达到 128 bit 以上高强度安全基准（请确保口令非公开诗词、名言或常见句子）。",
		entropyHintMax: "已达到 SHA-256 私钥理论熵上限 256 bit (2²⁵⁶)（请确保口令完全随机且仅自己掌握）。"
	};

	function t(key, params) {
		var str;
		if (global.I18n && typeof global.I18n.t === "function") {
			str = global.I18n.t(key, params);
		} else {
			str = FALLBACK_STRINGS[key] || key;
			if (params) {
				for (var k in params) {
					if (Object.prototype.hasOwnProperty.call(params, k)) {
						str = str.split("{" + k + "}").join(String(params[k]));
					}
				}
			}
		}
		return str;
	}

	function log2(x) {
		return Math.log(x) / Math.LN2;
	}

	function log2Factorial(n) {
		var sum = 0;
		for (var i = 2; i <= n; i++) {
			sum += log2(i);
		}
		return sum;
	}

	function toCodePoints(str) {
		var points = [];
		for (var i = 0; i < str.length; i++) {
			var code = str.charCodeAt(i);
			if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
				var next = str.charCodeAt(i + 1);
				if (next >= 0xDC00 && next <= 0xDFFF) {
					points.push(((code - 0xD800) << 10) + (next - 0xDC00) + 0x10000);
					i++;
					continue;
				}
			}
			points.push(code);
		}
		return points;
	}

	function utf8ByteLength(codePoints) {
		var bytes = 0;
		for (var i = 0; i < codePoints.length; i++) {
			var cp = codePoints[i];
			if (cp <= 0x7F) bytes += 1;
			else if (cp <= 0x7FF) bytes += 2;
			else if (cp <= 0xFFFF) bytes += 3;
			else bytes += 4;
		}
		return bytes;
	}

	function classifyScript(cp) {
		if (cp <= 0x7F) return "ascii";
		if (
			(cp >= 0x4E00 && cp <= 0x9FFF) ||
			(cp >= 0x3400 && cp <= 0x4DBF) ||
			(cp >= 0xF900 && cp <= 0xFAFF) ||
			(cp >= 0x20000 && cp <= 0x2A6DF)
		) {
			return "cjk";
		}
		if ((cp >= 0x3000 && cp <= 0x303F) || (cp >= 0xFF00 && cp <= 0xFFEF)) {
			return "cjkPunct";
		}
		if (cp >= 0x3040 && cp <= 0x30FF) return "kana";
		if (cp >= 0xAC00 && cp <= 0xD7AF) return "hangul";
		if (cp >= 0x0400 && cp <= 0x04FF) return "cyrillic";
		if ((cp >= 0x0600 && cp <= 0x06FF) || (cp >= 0x0750 && cp <= 0x077F)) {
			return "arabic";
		}
		if ((cp >= 0x00C0 && cp <= 0x024F) || (cp >= 0x1E00 && cp <= 0x1EFF)) {
			return "latinExt";
		}
		return "unicodeOther";
	}

	var SCRIPT_POOL_SIZES = {
		cjk: 3500,
		cjkPunct: 96,
		kana: 160,
		hangul: 2000,
		cyrillic: 66,
		arabic: 50,
		latinExt: 64,
		unicodeOther: 128
	};

	function isAsciiAlnum(cp) {
		return (
			(cp >= 0x30 && cp <= 0x39) ||
			(cp >= 0x41 && cp <= 0x5A) ||
			(cp >= 0x61 && cp <= 0x7A)
		);
	}

	function normalizeAsciiChar(cp) {
		if (cp >= 0x41 && cp <= 0x5A) return cp + 32;
		return cp;
	}

	function detectKeyboardWalks(str, weights) {
		var lower = str.toLowerCase();
		var found = false;
		var i, r, row, rev, len;

		for (r = 0; r < KEYBOARD_ROWS.length; r++) {
			row = KEYBOARD_ROWS[r];
			rev = row.split("").reverse().join("");
			var dirs = [row, rev];
			for (var d = 0; d < dirs.length; d++) {
				var seq = dirs[d];
				i = 0;
				while (i < lower.length - 2) {
					var tri = lower.substring(i, i + 3);
					var pos = seq.indexOf(tri);
					if (pos !== -1) {
						len = 3;
						while (
							i + len < lower.length &&
							pos + len < seq.length &&
							lower.charAt(i + len) === seq.charAt(pos + len)
						) {
							len++;
						}
						for (var k = i + 2; k < i + len && k < weights.length; k++) {
							if (weights[k] > 0.2) weights[k] = 0.2;
						}
						found = true;
						i += len - 1;
					} else {
						i++;
					}
				}
			}
		}
		return found;
	}

	function detectCommonPatterns(str) {
		var lower = str.toLowerCase();
		var normSpace = lower.replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
		var compact = lower.replace(/[\s_\-\.]+/g, "");
		var len = str.length || 1;
		var i;

		for (i = 0; i < NOTORIOUS_PHRASES.length; i++) {
			var phrase = NOTORIOUS_PHRASES[i];
			var phraseCompact = phrase.replace(/\s+/g, "");
			if (normSpace.indexOf(phrase) !== -1 || compact.indexOf(phraseCompact) !== -1) {
				var coverage = Math.min(1, phrase.length / len);
				return { matched: true, severe: coverage >= 0.72, matchedChars: phrase.length };
			}
		}

		var matchedChars = 0;
		for (i = 0; i < WEAK_TOKENS.length; i++) {
			var tok = WEAK_TOKENS[i];
			if (lower.indexOf(tok) !== -1) {
				matchedChars += tok.length;
			}
		}

		if (matchedChars > 0) {
			var tokenCoverage = Math.min(1, matchedChars / len);
			return {
				matched: true,
				severe: tokenCoverage >= 0.75 && len <= 20,
				matchedChars: Math.min(len, matchedChars)
			};
		}

		return { matched: false, severe: false, matchedChars: 0 };
	}

	function getStrengthLevel(bits, length) {
		if (length === 0) return "empty";
		if (bits < 40) return "critical";
		if (bits < 64) return "weak";
		if (bits < 80) return "fair";
		if (bits < 128) return "good";
		if (bits < 192) return "strong";
		return "max";
	}

	function formatBits(val) {
		if (!val || val <= 0) return "0";
		if (val >= MAX_PRIVATE_KEY_BITS) return String(MAX_PRIVATE_KEY_BITS);
		return val.toFixed(1);
	}

	function formatPercent(pct) {
		if (!pct || pct <= 0) return "0%";
		if (pct >= 100) return "100%";
		return pct.toFixed(1) + "%";
	}

	function analyze(passphrase) {
		var str = typeof passphrase === "string" ? passphrase : "";
		var codePoints = toCodePoints(str);
		var length = codePoints.length;
		var utf8Bytes = utf8ByteLength(codePoints);

		var pools = {
			lower: false,
			upper: false,
			digit: false,
			symbol: false,
			unicode: false
		};

		if (length === 0) {
			return {
				length: 0,
				utf8Bytes: 0,
				uniqueChars: 0,
				rawPoolBits: 0,
				effectivePoolSize: 0,
				penaltyBits: 0,
				unclampedBits: 0,
				bits: 0,
				maxBits: MAX_PRIVATE_KEY_BITS,
				percent: 0,
				capped: false,
				level: "empty",
				pools: pools,
				flags: {
					tooShort: false,
					hasRepetition: false,
					hasSequence: false,
					hasCommonPattern: false,
					isSimplePhrase: false
				}
			};
		}

		var hasSpace = false;
		var spaceCount = 0;
		var groupCounts = Object.create(null);
		var uniqueMap = Object.create(null);
		var uniqueChars = 0;
		var i, cp;

		// 对超长输入截断模式分析窗口（仍保留真实字符数与 UTF-8 字节数），防止 O(N^2) 卡死浏览器
		var MAX_ANALYZE_LEN = 512;
		var sampleCodePoints = length > MAX_ANALYZE_LEN ? codePoints.slice(0, MAX_ANALYZE_LEN) : codePoints;
		var sampleLen = sampleCodePoints.length;
		var sampleStr = length > MAX_ANALYZE_LEN ? str.slice(0, MAX_ANALYZE_LEN * 2) : str;

		for (i = 0; i < sampleLen; i++) {
			cp = sampleCodePoints[i];
			if (!uniqueMap[cp]) {
				uniqueMap[cp] = true;
				uniqueChars++;
			}

			var script = classifyScript(cp);
			groupCounts[script] = (groupCounts[script] || 0) + 1;

			if (script === "ascii") {
				if (cp >= 0x61 && cp <= 0x7A) pools.lower = true;
				else if (cp >= 0x41 && cp <= 0x5A) pools.upper = true;
				else if (cp >= 0x30 && cp <= 0x39) pools.digit = true;
				else if (cp === 0x20) {
					hasSpace = true;
					spaceCount++;
				} else {
					pools.symbol = true;
				}
			} else {
				pools.unicode = true;
			}
		}

		var asciiPool = 0;
		if (pools.lower) asciiPool += 26;
		if (pools.upper) asciiPool += 26;
		if (pools.digit) asciiPool += 10;
		if (pools.symbol) asciiPool += 32;
		if (hasSpace) asciiPool += 1;
		if (groupCounts.ascii && asciiPool === 0) asciiPool = 32;

		// Multinomial exact pool capacity: log2(L! / prod(n_k!)) + sum(n_k * log2(N_k))
		var rawPoolBits = log2Factorial(sampleLen);
		var scriptKeys = Object.keys(groupCounts);
		for (i = 0; i < scriptKeys.length; i++) {
			var sk = scriptKeys[i];
			var count = groupCounts[sk];
			var poolSize = sk === "ascii" ? asciiPool : (SCRIPT_POOL_SIZES[sk] || 128);
			rawPoolBits -= log2Factorial(count);
			if (poolSize > 1) {
				rawPoolBits += count * log2(poolSize);
			}
		}

		var effectivePoolSize = Math.max(1, Math.round(Math.pow(2, rawPoolBits / sampleLen)));

		// Per-position weights for redundancy / sequence discounting
		var weights = [];
		for (i = 0; i < sampleLen; i++) weights.push(1.0);

		var hasRepetition = false;
		var hasSequence = false;

		// 1. Consecutive identical characters
		var runLen = 1;
		for (i = 1; i < sampleLen; i++) {
			if (sampleCodePoints[i] === sampleCodePoints[i - 1]) {
				runLen++;
				if (weights[i] > 0.15) weights[i] = 0.15;
				if (runLen >= 3) hasRepetition = true;
			} else {
				runLen = 1;
			}
		}

		// 2. Periodic repetition (e.g., "abcabcabc", "passpasspass")
		var maxPeriod = Math.min(Math.floor(sampleLen / 2), 64);
		for (var p = 1; p <= maxPeriod; p++) {
			var matches = 0;
			var total = sampleLen - p;
			for (i = p; i < sampleLen; i++) {
				if (sampleCodePoints[i] === sampleCodePoints[i - p]) matches++;
			}
			if (total >= 3 && matches / total >= 0.8) {
				for (i = p; i < sampleLen; i++) {
					if (sampleCodePoints[i] === sampleCodePoints[i - p] && weights[i] > 0.15) {
						weights[i] = 0.15;
					}
				}
				hasRepetition = true;
				break;
			}
		}

		// 3. Repeated 3-codepoint chunks (non-overlapping)
		if (sampleLen >= 6) {
			var seenTri = Object.create(null);
			for (i = 0; i <= sampleLen - 3; i++) {
				var triKey = sampleCodePoints[i] + "," + sampleCodePoints[i + 1] + "," + sampleCodePoints[i + 2];
				if (Object.prototype.hasOwnProperty.call(seenTri, triKey) && i - seenTri[triKey] >= 3) {
					for (var m = i; m < i + 3; m++) {
						if (weights[m] > 0.35) weights[m] = 0.35;
					}
					hasRepetition = true;
				} else if (!Object.prototype.hasOwnProperty.call(seenTri, triKey)) {
					seenTri[triKey] = i;
				}
			}
		}

		// 4. Ascending / descending code point sequences (length >= 3)
		var seqRun = 1;
		var prevDiff = 0;
		for (i = 1; i < sampleLen; i++) {
			var curr = isAsciiAlnum(sampleCodePoints[i]) ? normalizeAsciiChar(sampleCodePoints[i]) : sampleCodePoints[i];
			var prev = isAsciiAlnum(sampleCodePoints[i - 1]) ? normalizeAsciiChar(sampleCodePoints[i - 1]) : sampleCodePoints[i - 1];
			var diff = curr - prev;
			if ((diff === 1 || diff === -1) && (seqRun === 1 || diff === prevDiff)) {
				seqRun++;
				prevDiff = diff;
				if (seqRun >= 3) {
					if (weights[i] > 0.2) weights[i] = 0.2;
					hasSequence = true;
				}
			} else {
				seqRun = 1;
				prevDiff = 0;
			}
		}

		// 5. Keyboard walks (ASCII only strings or ASCII positions)
		if (sampleLen === sampleStr.length && detectKeyboardWalks(sampleStr, weights)) {
			hasSequence = true;
		}

		var effectiveLen = 0;
		for (i = 0; i < sampleLen; i++) effectiveLen += weights[i];
		var lenFactor = effectiveLen / sampleLen;

		// 6. Low unique-character diversity adjustment
		var diversityFactor = 1.0;
		if (sampleLen >= 4 && effectivePoolSize > 1) {
			var expectedUnique = effectivePoolSize * (1 - Math.pow((effectivePoolSize - 1) / effectivePoolSize, sampleLen));
			if (uniqueChars < 0.75 * expectedUnique) {
				diversityFactor = Math.max(0.25, uniqueChars / (0.75 * expectedUnique));
				if (diversityFactor < 0.85) hasRepetition = true;
			}
		}

		var estimatedBits = rawPoolBits * lenFactor * Math.sqrt(diversityFactor);

		// 7. Pure lowercase + spaces natural-language phrase discount
		var isSimplePhrase = false;
		if (
			sampleLen >= 10 &&
			pools.lower &&
			!pools.upper &&
			!pools.digit &&
			!pools.symbol &&
			!pools.unicode &&
			spaceCount >= 2
		) {
			estimatedBits *= 0.65;
			isSimplePhrase = true;
		}

		// 8. Common brain-wallet / dictionary pattern check
		var commonCheck = detectCommonPatterns(sampleStr);
		var hasCommonPattern = commonCheck.matched;
		if (hasCommonPattern) {
			if (commonCheck.severe) {
				estimatedBits = Math.min(estimatedBits * 0.25, 22);
			} else {
				var frac = commonCheck.matchedChars / sampleLen;
				estimatedBits *= Math.max(0.35, 1 - frac * 0.65);
			}
		}

		if (estimatedBits < 0) estimatedBits = 0;

		var penaltyBits = Math.max(0, rawPoolBits - estimatedBits);
		var capped = estimatedBits > MAX_PRIVATE_KEY_BITS;
		var effectiveBits = capped ? MAX_PRIVATE_KEY_BITS : estimatedBits;
		var percent = (effectiveBits / MAX_PRIVATE_KEY_BITS) * 100;
		var minLen = getActiveMinLength();

		return {
			length: length,
			utf8Bytes: utf8Bytes,
			uniqueChars: uniqueChars,
			rawPoolBits: rawPoolBits,
			effectivePoolSize: effectivePoolSize,
			penaltyBits: penaltyBits,
			unclampedBits: estimatedBits,
			bits: effectiveBits,
			maxBits: MAX_PRIVATE_KEY_BITS,
			percent: percent,
			capped: capped,
			level: getStrengthLevel(effectiveBits, length),
			pools: pools,
			flags: {
				tooShort: length > 0 && length < minLen,
				hasRepetition: hasRepetition,
				hasSequence: hasSequence,
				hasCommonPattern: hasCommonPattern,
				isSimplePhrase: isSimplePhrase
			}
		};
	}

	function getLevelKey(level) {
		var map = {
			empty: "entropyLevelEmpty",
			critical: "entropyLevelCritical",
			weak: "entropyLevelWeak",
			fair: "entropyLevelFair",
			good: "entropyLevelGood",
			strong: "entropyLevelStrong",
			max: "entropyLevelMax"
		};
		return map[level] || "entropyLevelEmpty";
	}

	function setPoolChip(id, active) {
		var el = document.getElementById(id);
		if (!el) return;
		if (active) {
			el.classList.add("active");
		} else {
			el.classList.remove("active");
		}
	}

	function render(passphrase) {
		var card = document.getElementById("brainentropy");
		if (!card) return null;

		var res = analyze(passphrase);
		var minLen = getActiveMinLength();

		card.className = "entropy-card level-" + res.level;

		var badgeEl = document.getElementById("entropybadge");
		if (badgeEl) {
			badgeEl.textContent = t(getLevelKey(res.level));
		}

		var powExpEl = document.getElementById("entropypowexp");
		if (powExpEl) {
			powExpEl.textContent = formatBits(res.bits);
		}

		var bitsEl = document.getElementById("entropybits");
		if (bitsEl) {
			bitsEl.textContent = formatBits(res.bits);
		}

		var pctEl = document.getElementById("entropypct");
		if (pctEl) {
			pctEl.textContent = formatPercent(res.percent);
		}

		var fillEl = document.getElementById("entropybarfill");
		if (fillEl) {
			fillEl.style.width = Math.min(100, Math.max(0, res.percent)).toFixed(2) + "%";
		}

		var barEl = document.getElementById("entropyprogressbar");
		if (barEl && barEl.setAttribute) {
			barEl.setAttribute("aria-valuenow", formatBits(res.bits));
		}

		var statLenEl = document.getElementById("entropystatlen");
		if (statLenEl) {
			statLenEl.textContent = t("entropyStatLen", { chars: res.length, bytes: res.utf8Bytes });
			if (res.flags.tooShort) {
				statLenEl.classList.add("warn");
			} else {
				statLenEl.classList.remove("warn");
			}
		}

		var statUniqueEl = document.getElementById("entropystatunique");
		if (statUniqueEl) {
			statUniqueEl.textContent = t("entropyStatUnique", { unique: res.uniqueChars });
		}

		var statPoolEl = document.getElementById("entropystatpool");
		if (statPoolEl) {
			statPoolEl.textContent = t("entropyStatPool", { pool: res.effectivePoolSize });
		}

		var statPenaltyEl = document.getElementById("entropystatpenalty");
		if (statPenaltyEl) {
			if (res.penaltyBits >= 1) {
				statPenaltyEl.textContent = t("entropyStatPenalty", { penalty: res.penaltyBits.toFixed(1) });
				statPenaltyEl.style.display = "inline-flex";
			} else {
				statPenaltyEl.textContent = "";
				statPenaltyEl.style.display = "none";
			}
		}

		var statCappedEl = document.getElementById("entropystatcapped");
		if (statCappedEl) {
			if (res.capped) {
				statCappedEl.textContent = t("entropyStatCapped", { raw: Math.round(res.unclampedBits) });
				statCappedEl.style.display = "inline-flex";
			} else {
				statCappedEl.textContent = "";
				statCappedEl.style.display = "none";
			}
		}

		setPoolChip("entropypoollower", res.pools.lower);
		setPoolChip("entropypoolupper", res.pools.upper);
		setPoolChip("entropypooldigit", res.pools.digit);
		setPoolChip("entropypoolsymbol", res.pools.symbol);
		setPoolChip("entropypoolunicode", res.pools.unicode);

		var hintEl = document.getElementById("entropyhint");
		if (hintEl) {
			var hintClass = "entropy-hint";
			if (res.length === 0) {
				hintEl.textContent = t("entropyHintEmpty");
			} else if (res.flags.hasCommonPattern) {
				hintEl.textContent = t("entropyHintCommon");
				hintClass += " danger";
			} else if (res.flags.tooShort) {
				hintEl.textContent = t("entropyHintTooShort", {
					min: minLen,
					need: Math.max(1, minLen - res.length)
				});
				hintClass += " warn";
			} else if (res.flags.hasRepetition || res.flags.hasSequence) {
				hintEl.textContent = t("entropyHintPatterns");
				hintClass += " warn";
			} else if (res.capped) {
				hintEl.textContent = t("entropyHintMax");
				hintClass += " good";
			} else if (res.bits >= 128) {
				hintEl.textContent = t("entropyHintStrong");
				hintClass += " good";
			} else {
				hintEl.textContent = t("entropyHintLow");
				hintClass += " warn";
			}
			hintEl.className = hintClass;
		}

		return res;
	}

	var PassphraseEntropy = {
		MAX_PRIVATE_KEY_BITS: MAX_PRIVATE_KEY_BITS,
		analyze: analyze,
		formatBits: formatBits,
		render: render
	};

	global.PassphraseEntropy = PassphraseEntropy;
})(window);
