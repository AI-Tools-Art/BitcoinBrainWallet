/**
 * 比特币脑钱包核心模块
 * 算法：SHA256(口令) -> secp256k1 私钥 -> P2PKH 地址、P2WPKH(bc1q) 地址 & WIF 私钥
 */
(function (global) {
	var FALLBACK_MESSAGES = {
		passphraseTooShort: "这个密码太短了 \n\n",
		passphraseWarning: "警告：选择一个足够强大的口令非常重要，它可以避免你的私钥被暴力破解。 此外，UTF-8编码有效。请注意区分全角/半角",
		passphraseDoesNotMatch: "两次输入的口令不一致",
		testnetActivated: "测试网模式已激活 (TESTNET)",
		segwitNoteCompressed: "基于压缩公钥生成（BIP173 Bech32），可直接配合下方压缩私钥 (WIF) 导入现代钱包。",
		segwitNoteUncompressed: "未生成：只有压缩地址格式支持隔离见证地址（P2WPKH / bc1q）。如需生成隔离见证地址，请勾选上方「压缩地址？」。",
		compressedSegwitHint: "提示：只有压缩地址格式支持隔离见证地址（P2WPKH / bc1q）",
		copyBtn: "复制",
		copiedBtn: "已复制",
		statusLocal: "✔ 当前正在本地文件模式运行（推荐离线使用以保障私钥安全）",
		statusOnline: "⚠ 当前通过网络协议运行，建议将本工具保存到本地后断网离线打开"
	};

	function t(key, params) {
		if (global.I18n && typeof global.I18n.t === "function") {
			return global.I18n.t(key, params);
		}
		var str = FALLBACK_MESSAGES[key] || key;
		if (params && typeof str === "string") {
			for (var k in params) {
				if (Object.prototype.hasOwnProperty.call(params, k)) {
					str = str.split("{" + k + "}").join(String(params[k]));
				}
			}
		}
		return str;
	}

	function isEmbeddedInFrame() {
		try {
			return !!(global.top && global.self && global.self !== global.top);
		} catch (e) {
			return true;
		}
	}

	function enforceAntiFraming() {
		if (!isEmbeddedInFrame()) return false;
		var guard = document.getElementById("frameguard");
		var mainEl = document.getElementById("main");
		if (guard) guard.style.display = "flex";
		if (mainEl) mainEl.style.display = "none";
		return true;
	}

	function safeDecodeURIComponent(str) {
		try {
			return decodeURIComponent(str);
		} catch (e) {
			return str;
		}
	}

	function getQueryString() {
		var result = Object.create(null);
		var queryString = (global.location && global.location.search) ? global.location.search.substring(1) : "";
		var re = /([^&=]+)=([^&]*)/g;
		var m;
		while ((m = re.exec(queryString)) !== null) {
			var k = safeDecodeURIComponent(m[1]);
			if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
			result[k] = safeDecodeURIComponent(m[2]);
		}
		return result;
	}

	function clearKeyPool() {
		if (typeof Bitcoin !== "undefined" && Bitcoin.KeyPool && typeof Bitcoin.KeyPool.reset === "function") {
			Bitcoin.KeyPool.reset();
		}
	}

	var isTestnetActive = false;
	var activeTestChain = "testnet4";
	var networkListeners = [];
	var lastDerivedCompressed = null;
	var lastDerivedWallet = null;
	var lastDerivedWeakInfo = null;
	var copyTimers = [];

	var TEST_CHAINS = {
		testnet4: {
			id: "testnet4",
			faucets: [
				{ label: "mempool.space Testnet4 Faucet ↗", url: "https://mempool.space/testnet4/faucet" },
				{ label: "coinfaucet.eu (Testnet4) ↗", url: "https://coinfaucet.eu/en/btc-testnet4/" }
			],
			explorer: { label: "mempool.space/testnet4 ↗", url: "https://mempool.space/testnet4" }
		},
		mutinynet: {
			id: "mutinynet",
			faucets: [
				{ label: "faucet.mutinynet.com ↗", url: "https://faucet.mutinynet.com" }
			],
			explorer: { label: "mutinynet.com ↗", url: "https://mutinynet.com" }
		},
		testnet3: {
			id: "testnet3",
			faucets: [
				{ label: "coinfaucet.eu (Testnet3) ↗", url: "https://coinfaucet.eu/en/btc-testnet/" }
			],
			explorer: { label: "mempool.space/testnet ↗", url: "https://mempool.space/testnet" }
		},
		signet: {
			id: "signet",
			faucets: [
				{ label: "alt.signetfaucet.com ↗", url: "https://alt.signetfaucet.com" }
			],
			explorer: { label: "mempool.space/signet ↗", url: "https://mempool.space/signet" }
		}
	};

	function renderFaucetBanner() {
		var banner = document.getElementById("testnet");
		var titleEl = document.getElementById("testnettitle");
		if (titleEl) {
			titleEl.textContent = t("testnetActivated");
		}
		if (banner) {
			banner.style.display = isTestnetActive ? "block" : "none";
		}

		var mainBtn = document.getElementById("netbtnmainnet");
		var faucetBtn = document.getElementById("netbtnfaucet");
		if (mainBtn && mainBtn.classList) {
			if (!isTestnetActive) mainBtn.classList.add("active");
			else mainBtn.classList.remove("active");
			mainBtn.setAttribute("aria-pressed", !isTestnetActive ? "true" : "false");
		}
		if (faucetBtn && faucetBtn.classList) {
			if (isTestnetActive) faucetBtn.classList.add("active");
			else faucetBtn.classList.remove("active");
			faucetBtn.setAttribute("aria-pressed", isTestnetActive ? "true" : "false");
		}

		if (document.body && document.body.classList) {
			if (isTestnetActive) document.body.classList.add("is-testnet");
			else document.body.classList.remove("is-testnet");
		}

		var chainButtons = document.querySelectorAll ? document.querySelectorAll("#faucetchainbar .faucet-chain-btn[data-chain]") : [];
		for (var i = 0; i < chainButtons.length; i++) {
			var isAct = chainButtons[i].getAttribute("data-chain") === activeTestChain;
			if (chainButtons[i].classList) {
				if (isAct) chainButtons[i].classList.add("active");
				else chainButtons[i].classList.remove("active");
			}
			chainButtons[i].setAttribute("aria-pressed", isAct ? "true" : "false");
		}

		var linksEl = document.getElementById("faucetlinks");
		var chainCfg = TEST_CHAINS[activeTestChain] || TEST_CHAINS.testnet4;
		if (linksEl && chainCfg) {
			linksEl.innerHTML = "";
			if (document.createElement) {
				for (var f = 0; f < chainCfg.faucets.length; f++) {
					var fc = chainCfg.faucets[f];
					var a = document.createElement("a");
					a.className = "faucet-link";
					a.setAttribute("href", fc.url);
					a.setAttribute("target", "_blank");
					a.setAttribute("rel", "noopener noreferrer");
					a.textContent = fc.label;
					linksEl.appendChild(a);
				}
				if (chainCfg.explorer) {
					var expA = document.createElement("a");
					expA.className = "faucet-link";
					expA.setAttribute("href", chainCfg.explorer.url);
					expA.setAttribute("target", "_blank");
					expA.setAttribute("rel", "noopener noreferrer");
					expA.textContent = chainCfg.explorer.label;
					linksEl.appendChild(expA);
				}
			}
		}
	}

	function copyTextToClipboard(text) {
		if (!text) return Promise.resolve(false);
		if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === "function") {
			return global.navigator.clipboard.writeText(text).then(function () {
				return true;
			}, function () {
				return fallbackCopyText(text);
			});
		}
		return Promise.resolve(fallbackCopyText(text));
	}

	function fallbackCopyText(text) {
		try {
			var ta = document.createElement("textarea");
			ta.value = text;
			ta.setAttribute("readonly", "");
			ta.style.position = "fixed";
			ta.style.top = "-9999px";
			ta.style.left = "-9999px";
			document.body.appendChild(ta);
			ta.focus();
			ta.select();
			var ok = document.execCommand && document.execCommand("copy");
			if (ta.parentNode) {
				ta.parentNode.removeChild(ta);
			}
			return !!ok;
		} catch (e) {
			return false;
		}
	}

	function clearCopyTimers() {
		for (var i = 0; i < copyTimers.length; i++) {
			if (global.clearTimeout) {
				global.clearTimeout(copyTimers[i]);
			}
		}
		copyTimers = [];
	}

	function resetCopyButtons() {
		clearCopyTimers();
		if (!document.querySelectorAll) return;
		var buttons = document.querySelectorAll(".btn-copy[data-copy-target]");
		for (var i = 0; i < buttons.length; i++) {
			var btn = buttons[i];
			btn.classList.remove("copied");
			var label = btn.querySelector ? btn.querySelector(".btn-copy-label") : null;
			if (label) {
				label.textContent = t("copyBtn");
			}
		}
	}

	function handleCopyClick(button) {
		var targetId = button.getAttribute("data-copy-target");
		if (!targetId) return;
		var targetEl = document.getElementById(targetId);
		if (!targetEl) return;
		var text = (targetEl.textContent || "").trim();
		if (!text) return;

		copyTextToClipboard(text).then(function (ok) {
			if (!ok) return;
			button.classList.add("copied");
			var label = button.querySelector ? button.querySelector(".btn-copy-label") : null;
			if (label) {
				label.textContent = t("copiedBtn");
			}
			if (global.setTimeout) {
				var timer = global.setTimeout(function () {
					button.classList.remove("copied");
					if (label) {
						label.textContent = t("copyBtn");
					}
				}, 1800);
				copyTimers.push(timer);
			}
		});
	}

	var BrainWallet = {
		minPassphraseLength: 15,

		isTestnet: function () {
			return isTestnetActive;
		},

		getTestChain: function () {
			return activeTestChain;
		},

		onNetworkChange: function (listener) {
			if (typeof listener === "function") {
				networkListeners.push(listener);
			}
		},

		setNetworkMode: function (enableTestnet, chainName, silent) {
			var prevTestnet = isTestnetActive;
			var prevChain = activeTestChain;

			isTestnetActive = !!enableTestnet;
			if (chainName && TEST_CHAINS[chainName]) {
				activeTestChain = chainName;
			}

			Bitcoin.Address.networkVersion = isTestnetActive ? 0x6F : 0x00;
			Bitcoin.ECKey.privateKeyPrefix = isTestnetActive ? 0xEF : 0x80;

			renderFaucetBanner();

			// 如果主网/测试网发生切换且当前已展示派生结果，立即按新网络重算或清空，杜绝跨网地址混用
			if (prevTestnet !== isTestnetActive) {
				var keyArea = document.getElementById("brainkeyarea");
				if (keyArea && keyArea.classList.contains("visible")) {
					var passphraseInput = document.getElementById("brainpassphrase");
					var confirmInput = document.getElementById("brainpassphraseconfirm");
					var showCheckbox = document.getElementById("brainpassphraseshow");
					var compressedCheckbox = document.getElementById("braincompressed");
					var key = passphraseInput ? String(passphraseInput.value || "") : "";
					var keyConfirm = confirmInput ? String(confirmInput.value || "") : "";
					var canRederive = key.length >= BrainWallet.minPassphraseLength &&
						((showCheckbox && showCheckbox.checked) || key === keyConfirm);
					if (canRederive) {
						var compressed = compressedCheckbox ? !!compressedCheckbox.checked : true;
						var wallet = BrainWallet.deriveWallet(key, compressed);
						lastDerivedCompressed = compressed;
						lastDerivedWallet = wallet;
						document.getElementById("brainbtcaddress").textContent = wallet.address;
						document.getElementById("brainbtcsegwitaddress").textContent = wallet.segwitAddress;
						document.getElementById("brainbtcprivwif").textContent = wallet.privateKeyWif;
						BrainWallet.updateSegwitNote(compressed);
						var qrMap = {
							brainqrcodepublic: wallet.address,
							brainqrcodeprivate: wallet.privateKeyWif
						};
						if (compressed && wallet.segwitAddress) {
							qrMap.brainqrcodesegwit = wallet.segwitAddress;
						} else {
							document.getElementById("brainqrcodesegwit").innerHTML = "";
						}
						global.QRCodeHelper.showQrCode(qrMap);
						resetCopyButtons();
					} else {
						BrainWallet.clear();
					}
				}
			}

			if (!silent && (prevTestnet !== isTestnetActive || prevChain !== activeTestChain)) {
				var payload = {
					isTestnet: isTestnetActive,
					testChain: activeTestChain,
					networkChanged: prevTestnet !== isTestnetActive,
					chainChanged: prevChain !== activeTestChain
				};
				for (var i = 0; i < networkListeners.length; i++) {
					try {
						networkListeners[i](payload);
					} catch (e) {}
				}
			}
		},

		getLastWallet: function () {
			if (!lastDerivedWallet) return null;
			return {
				address: lastDerivedWallet.address,
				segwitAddress: lastDerivedWallet.segwitAddress,
				privateKeyWif: lastDerivedWallet.privateKeyWif,
				compressed: lastDerivedCompressed
			};
		},

		// 根据口令计算比特币地址（P2PKH + P2WPKH）与 WIF 私钥（纯计算方法，便于测试复用）
		deriveWallet: function (passphrase, compressed) {
			if (Bitcoin.Address.networkVersion !== 0x00 && Bitcoin.Address.networkVersion !== 0x6F) {
				throw new Error("Unsupported Address.networkVersion: " + Bitcoin.Address.networkVersion);
			}
			var useTestnet = (Bitcoin.Address.networkVersion === 0x6F);
			var expectedPrefix = useTestnet ? 0xEF : 0x80;
			if (Bitcoin.ECKey.privateKeyPrefix !== expectedPrefix) {
				throw new Error("Network configuration mismatch between Address.networkVersion and ECKey.privateKeyPrefix");
			}

			var bytes = Crypto.SHA256(String(passphrase), { asBytes: true });
			var btcKey = new Bitcoin.ECKey(bytes);
			try {
				if (!btcKey || !btcKey.priv || btcKey.error) {
					throw new Error("Derived private key is outside valid secp256k1 range");
				}
				btcKey.setCompressed(!!compressed);

				// 按 BIP141 / BIP173 规范，仅压缩公钥格式支持 P2WPKH (bc1q / tb1q) 隔离见证地址
				var segwitAddress = "";
				if (compressed) {
					var compressedPub = btcKey.getPubPoint().getEncoded(1);
					var segwitPubKeyHash = Bitcoin.Util.sha256ripe160(compressedPub);
					var hrp = useTestnet ? "tb" : "bc";
					segwitAddress = global.Bech32.encodeSegWitAddress(hrp, 0, segwitPubKeyHash);
				}

				var address = btcKey.getBitcoinAddress();
				var privateKeyWif = btcKey.getBitcoinWalletImportFormat();

				// 严格校验派生结果与目标网络一致，杜绝主网/测试网地址与私钥错配
				if (!useTestnet) {
					if (!address || address.charAt(0) !== "1") {
						throw new Error("Mainnet P2PKH address prefix assertion failed");
					}
					if (compressed && (!segwitAddress || segwitAddress.indexOf("bc1q") !== 0)) {
						throw new Error("Mainnet P2WPKH address prefix assertion failed");
					}
					if (!privateKeyWif || !/^[KL5]/.test(privateKeyWif)) {
						throw new Error("Mainnet WIF prefix assertion failed");
					}
				} else {
					if (!address || !/^[mn]/.test(address)) {
						throw new Error("Testnet P2PKH address prefix assertion failed");
					}
					if (compressed && (!segwitAddress || segwitAddress.indexOf("tb1q") !== 0)) {
						throw new Error("Testnet P2WPKH address prefix assertion failed");
					}
					if (!privateKeyWif || !/^[c9]/.test(privateKeyWif)) {
						throw new Error("Testnet WIF prefix assertion failed");
					}
				}

				return {
					address: address,
					segwitAddress: segwitAddress,
					privateKeyWif: privateKeyWif
				};
			} finally {
				// 立即擦除原始私钥字节与 lib/bitcoinjs/eckey.js 自动写入的全局 KeyPool，防止私钥滞留内存
				if (bytes && bytes.length) {
					for (var bi = 0; bi < bytes.length; bi++) bytes[bi] = 0;
				}
				if (btcKey) {
					btcKey.priv = null;
				}
				clearKeyPool();
			}
		},

		updateWeakKeyWarning: function () {
			var warnEl = document.getElementById("brainweakwarn");
			if (!warnEl) return;
			if (!lastDerivedWeakInfo) {
				warnEl.textContent = "";
				warnEl.style.display = "none";
				return;
			}
			warnEl.textContent = t("brainWeakKeyWarn", { bits: lastDerivedWeakInfo.bitsText });
			warnEl.style.display = "block";
		},

		updateSegwitNote: function (compressed) {
			var segwitBlockEl = document.getElementById("brainsegwitblock");
			var segwitNoteEl = document.getElementById("brainsegwitnote");
			if (segwitBlockEl) {
				if (compressed) {
					segwitBlockEl.classList.remove("segwit-unavailable");
				} else {
					segwitBlockEl.classList.add("segwit-unavailable");
				}
			}
			if (!segwitNoteEl) return;
			segwitNoteEl.textContent = compressed ? t("segwitNoteCompressed") : t("segwitNoteUncompressed");
			segwitNoteEl.className = compressed ? "key-note" : "key-note warn";
		},

		updateCompressedHint: function () {
			var hintEl = document.getElementById("braincompressedhint");
			var compressedCheckbox = document.getElementById("braincompressed");
			if (!hintEl || !compressedCheckbox) return;
			if (compressedCheckbox.checked) {
				hintEl.textContent = "";
				hintEl.style.display = "none";
			} else {
				hintEl.textContent = t("compressedSegwitHint");
				hintEl.style.display = "inline-block";
			}
		},

		updateEntropy: function () {
			if (!global.PassphraseEntropy || typeof global.PassphraseEntropy.render !== "function") {
				return;
			}
			var passphraseInput = document.getElementById("brainpassphrase");
			var val = passphraseInput ? String(passphraseInput.value || "") : "";
			global.PassphraseEntropy.render(val);
		},

		updateDynamicText: function () {
			var warningEl = document.getElementById("brainwarning");
			if (warningEl) {
				warningEl.textContent = t("passphraseWarning");
			}

			renderFaucetBanner();

			var keyArea = document.getElementById("brainkeyarea");
			if (keyArea && keyArea.classList.contains("visible") && lastDerivedCompressed !== null) {
				BrainWallet.updateSegwitNote(lastDerivedCompressed);
			}
			BrainWallet.updateWeakKeyWarning();

			BrainWallet.updateCompressedHint();
			BrainWallet.updateEntropy();
			BrainWallet.updateProtocolStatus();
			resetCopyButtons();
		},

		view: function () {
			var passphraseInput = document.getElementById("brainpassphrase");
			var confirmInput = document.getElementById("brainpassphraseconfirm");
			var showCheckbox = document.getElementById("brainpassphraseshow");
			var compressedCheckbox = document.getElementById("braincompressed");

			var key = passphraseInput.value.toString();
			passphraseInput.value = key;
			var keyConfirm = confirmInput.value.toString();
			confirmInput.value = keyConfirm;

			if (key === keyConfirm || showCheckbox.checked) {
				if (key.length >= BrainWallet.minPassphraseLength) {
					var compressed = compressedCheckbox.checked;
					var wallet = BrainWallet.deriveWallet(key, compressed);
					lastDerivedCompressed = compressed;
					lastDerivedWallet = wallet;
					lastDerivedWeakInfo = null;
					if (global.PassphraseEntropy && typeof global.PassphraseEntropy.analyze === "function") {
						var ent = global.PassphraseEntropy.analyze(key);
						if (ent && (ent.bits < 64 || (ent.flags.hasCommonPattern && ent.bits < 96))) {
							lastDerivedWeakInfo = { bitsText: global.PassphraseEntropy.formatBits(ent.bits) };
						}
					}
					BrainWallet.updateWeakKeyWarning();
					document.getElementById("brainbtcaddress").textContent = wallet.address;
					document.getElementById("brainbtcsegwitaddress").textContent = wallet.segwitAddress;
					document.getElementById("brainbtcprivwif").textContent = wallet.privateKeyWif;

					BrainWallet.updateSegwitNote(compressed);

					var qrMap = {
						brainqrcodepublic: wallet.address,
						brainqrcodeprivate: wallet.privateKeyWif
					};
					if (compressed && wallet.segwitAddress) {
						qrMap.brainqrcodesegwit = wallet.segwitAddress;
					} else {
						document.getElementById("brainqrcodesegwit").innerHTML = "";
					}
					global.QRCodeHelper.showQrCode(qrMap);
					document.getElementById("brainkeyarea").classList.add("visible");
				} else {
					global.alert(t("passphraseTooShort") + t("passphraseWarning"));
					BrainWallet.clear();
				}
			} else {
				global.alert(t("passphraseDoesNotMatch"));
				BrainWallet.clear();
			}
		},

		clear: function () {
			var keyArea = document.getElementById("brainkeyarea");
			if (keyArea) keyArea.classList.remove("visible");
			lastDerivedCompressed = null;
			lastDerivedWallet = null;
			lastDerivedWeakInfo = null;
			BrainWallet.updateWeakKeyWarning();
			clearKeyPool();
			var addrEl = document.getElementById("brainbtcaddress");
			var swEl = document.getElementById("brainbtcsegwitaddress");
			var wifEl = document.getElementById("brainbtcprivwif");
			if (addrEl) addrEl.textContent = "";
			if (swEl) swEl.textContent = "";
			if (wifEl) wifEl.textContent = "";
			var segwitBlockEl = document.getElementById("brainsegwitblock");
			if (segwitBlockEl) {
				segwitBlockEl.classList.remove("segwit-unavailable");
			}
			var segwitNoteEl = document.getElementById("brainsegwitnote");
			if (segwitNoteEl) {
				segwitNoteEl.textContent = "";
				segwitNoteEl.className = "key-note";
			}
			var qrPub = document.getElementById("brainqrcodepublic");
			var qrSw = document.getElementById("brainqrcodesegwit");
			var qrPriv = document.getElementById("brainqrcodeprivate");
			if (qrPub) qrPub.innerHTML = "";
			if (qrSw) qrSw.innerHTML = "";
			if (qrPriv) qrPriv.innerHTML = "";
			resetCopyButtons();
		},

		// 退出页面或进入浏览器 bfcache 时彻底擦除口令、私钥与派生展示
		wipeAllSecrets: function () {
			var passphraseInput = document.getElementById("brainpassphrase");
			var confirmInput = document.getElementById("brainpassphraseconfirm");
			var showCheckbox = document.getElementById("brainpassphraseshow");
			if (passphraseInput) {
				passphraseInput.value = "";
				passphraseInput.setAttribute("type", "password");
			}
			if (confirmInput) confirmInput.value = "";
			if (showCheckbox) {
				showCheckbox.checked = false;
				BrainWallet.showToggle(false);
			}
			BrainWallet.clear();
			BrainWallet.updateEntropy();
		},

		showToggle: function (checked) {
			var passphraseInput = document.getElementById("brainpassphrase");
			var confirmInput = document.getElementById("brainpassphraseconfirm");
			var confirmLabel = document.getElementById("brainlabelconfirm");
			var confirmRow = document.getElementById("brainconfirmrow");
			if (checked) {
				passphraseInput.setAttribute("type", "text");
				confirmInput.classList.add("hidden-row");
				confirmLabel.classList.add("hidden-row");
				if (confirmRow) confirmRow.classList.add("is-hidden");
			} else {
				passphraseInput.setAttribute("type", "password");
				confirmInput.classList.remove("hidden-row");
				confirmLabel.classList.remove("hidden-row");
				if (confirmRow) confirmRow.classList.remove("is-hidden");
			}
		},

		updateProtocolStatus: function () {
			var statusEl = document.getElementById("protocolstatus");
			if (!statusEl) return;
			if (global.location.protocol === "file:") {
				statusEl.className = "status-good";
				statusEl.textContent = t("statusLocal");
			} else {
				statusEl.className = "status-warn";
				statusEl.textContent = t("statusOnline");
			}
		},

		checkTestnetMode: function () {
			var params = getQueryString();
			var chainParam = String(params.chain || params.network || "").toLowerCase();
			if (TEST_CHAINS[chainParam]) {
				activeTestChain = chainParam;
			}
			var enableTest =
				params.testnet === "true" ||
				params.testnet === "1" ||
				params.faucet === "true" ||
				params.faucet === "1" ||
				!!TEST_CHAINS[chainParam];
			BrainWallet.setNetworkMode(enableTest, activeTestChain, true);
		},

		init: function () {
			if (enforceAntiFraming()) return;

			var passphraseInput = document.getElementById("brainpassphrase");
			var confirmInput = document.getElementById("brainpassphraseconfirm");
			var showCheckbox = document.getElementById("brainpassphraseshow");
			var compressedCheckbox = document.getElementById("braincompressed");
			var viewButton = document.getElementById("brainview");
			var printButton = document.getElementById("brainprint");

			function handleEnter(event) {
				if (event.key === "Enter" || event.keyCode === 13) {
					BrainWallet.view();
				}
			}

			passphraseInput.addEventListener("focus", function () { this.select(); });
			confirmInput.addEventListener("focus", function () { this.select(); });
			passphraseInput.addEventListener("input", BrainWallet.updateEntropy);
			passphraseInput.addEventListener("change", BrainWallet.updateEntropy);
			passphraseInput.addEventListener("keypress", handleEnter);
			confirmInput.addEventListener("keypress", handleEnter);

			showCheckbox.addEventListener("change", function () {
				BrainWallet.showToggle(this.checked);
			});

			if (compressedCheckbox) {
				compressedCheckbox.addEventListener("change", function () {
					BrainWallet.updateCompressedHint();
				});
			}

			viewButton.addEventListener("click", function () {
				BrainWallet.view();
			});

			printButton.addEventListener("click", function () {
				global.print();
			});

			if (document.querySelectorAll) {
				var copyButtons = document.querySelectorAll(".btn-copy[data-copy-target]");
				for (var i = 0; i < copyButtons.length; i++) {
					(function (btn) {
						btn.addEventListener("click", function () {
							handleCopyClick(btn);
						});
					})(copyButtons[i]);
				}
			}

			if (global.I18n && typeof global.I18n.onChange === "function") {
				global.I18n.onChange(BrainWallet.updateDynamicText);
			}

			var mainNetBtn = document.getElementById("netbtnmainnet");
			var faucetNetBtn = document.getElementById("netbtnfaucet");
			var backToMainBtn = document.getElementById("netbacktomain");
			if (mainNetBtn) {
				mainNetBtn.addEventListener("click", function () {
					BrainWallet.setNetworkMode(false);
				});
			}
			if (faucetNetBtn) {
				faucetNetBtn.addEventListener("click", function () {
					BrainWallet.setNetworkMode(true, activeTestChain);
				});
			}
			if (backToMainBtn) {
				backToMainBtn.addEventListener("click", function () {
					BrainWallet.setNetworkMode(false);
				});
			}
			if (document.querySelectorAll) {
				var chainButtons = document.querySelectorAll("#faucetchainbar .faucet-chain-btn[data-chain]");
				for (var c = 0; c < chainButtons.length; c++) {
					(function (btn) {
						btn.addEventListener("click", function () {
							var ch = btn.getAttribute("data-chain");
							if (ch && TEST_CHAINS[ch]) {
								BrainWallet.setNetworkMode(true, ch);
							}
						});
					})(chainButtons[c]);
				}
			}

			if (global.addEventListener) {
				global.addEventListener("pagehide", BrainWallet.wipeAllSecrets);
			}

			BrainWallet.checkTestnetMode();
			BrainWallet.updateDynamicText();
			passphraseInput.focus();
		}
	};

	global.BrainWallet = BrainWallet;

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", BrainWallet.init);
	} else {
		BrainWallet.init();
	}
})(window);
