/**
 * 比特币脑钱包核心模块（中文版）
 * 算法：SHA256(口令) -> secp256k1 私钥 -> P2PKH 地址、P2WPKH(bc1q) 地址 & WIF 私钥
 */
(function (global) {
	var MESSAGES = {
		passphraseTooShort: "这个密码太短了 \n\n",
		passphraseWarning: "警告：选择一个足够强大的口令非常重要，它可以避免你的私钥被暴力破解。 此外，UTF-8编码有效。请注意区分全角/半角",
		passphraseDoesNotMatch: "两次输入的口令不一致",
		testnetActivated: "测试网模式已激活 (TESTNET)",
		segwitNoteCompressed: "基于压缩公钥生成（BIP173 Bech32），可直接配合下方压缩私钥 (WIF) 导入现代钱包。",
		segwitNoteUncompressed: "提示：P2WPKH 地址按协议固定由压缩公钥生成；若计划使用该地址收款并导入其他钱包，建议勾选上方「压缩地址？」获取对应的压缩私钥 (WIF)。"
	};

	function getQueryString() {
		var result = {};
		var queryString = global.location.search.substring(1);
		var re = /([^&=]+)=([^&]*)/g;
		var m;
		while ((m = re.exec(queryString)) !== null) {
			result[decodeURIComponent(m[1])] = decodeURIComponent(m[2]);
		}
		return result;
	}

	var BrainWallet = {
		minPassphraseLength: 15,

		// 根据口令计算比特币地址（P2PKH + P2WPKH）与 WIF 私钥（纯计算方法，便于测试复用）
		deriveWallet: function (passphrase, compressed) {
			var bytes = Crypto.SHA256(passphrase, { asBytes: true });
			var btcKey = new Bitcoin.ECKey(bytes);
			btcKey.setCompressed(!!compressed);

			// 按 BIP141 / BIP173 规范，P2WPKH (bc1q / tb1q) 始终使用 33 字节压缩公钥
			var compressedPub = btcKey.getPubPoint().getEncoded(1);
			var segwitPubKeyHash = Bitcoin.Util.sha256ripe160(compressedPub);
			var hrp = (Bitcoin.Address.networkVersion === 0x6F) ? "tb" : "bc";
			var segwitAddress = global.Bech32.encodeSegWitAddress(hrp, 0, segwitPubKeyHash);

			return {
				address: btcKey.getBitcoinAddress(),
				segwitAddress: segwitAddress,
				privateKeyWif: btcKey.getBitcoinWalletImportFormat()
			};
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
					document.getElementById("brainbtcaddress").textContent = wallet.address;
					document.getElementById("brainbtcsegwitaddress").textContent = wallet.segwitAddress;
					document.getElementById("brainbtcprivwif").textContent = wallet.privateKeyWif;

					var segwitNoteEl = document.getElementById("brainsegwitnote");
					if (segwitNoteEl) {
						segwitNoteEl.textContent = compressed ? MESSAGES.segwitNoteCompressed : MESSAGES.segwitNoteUncompressed;
						segwitNoteEl.className = compressed ? "key-note" : "key-note warn";
					}

					global.QRCodeHelper.showQrCode({
						brainqrcodepublic: wallet.address,
						brainqrcodesegwit: wallet.segwitAddress,
						brainqrcodeprivate: wallet.privateKeyWif
					});
					document.getElementById("brainkeyarea").classList.add("visible");
				} else {
					global.alert(MESSAGES.passphraseTooShort + MESSAGES.passphraseWarning);
					BrainWallet.clear();
				}
			} else {
				global.alert(MESSAGES.passphraseDoesNotMatch);
				BrainWallet.clear();
			}
		},

		clear: function () {
			var keyArea = document.getElementById("brainkeyarea");
			keyArea.classList.remove("visible");
			document.getElementById("brainbtcaddress").textContent = "";
			document.getElementById("brainbtcsegwitaddress").textContent = "";
			document.getElementById("brainbtcprivwif").textContent = "";
			var segwitNoteEl = document.getElementById("brainsegwitnote");
			if (segwitNoteEl) {
				segwitNoteEl.textContent = "";
				segwitNoteEl.className = "key-note";
			}
			document.getElementById("brainqrcodepublic").innerHTML = "";
			document.getElementById("brainqrcodesegwit").innerHTML = "";
			document.getElementById("brainqrcodeprivate").innerHTML = "";
		},

		showToggle: function (checked) {
			var passphraseInput = document.getElementById("brainpassphrase");
			var confirmInput = document.getElementById("brainpassphraseconfirm");
			var confirmLabel = document.getElementById("brainlabelconfirm");
			if (checked) {
				passphraseInput.setAttribute("type", "text");
				confirmInput.classList.add("hidden-row");
				confirmLabel.classList.add("hidden-row");
			} else {
				passphraseInput.setAttribute("type", "password");
				confirmInput.classList.remove("hidden-row");
				confirmLabel.classList.remove("hidden-row");
			}
		},

		updateProtocolStatus: function () {
			var statusEl = document.getElementById("protocolstatus");
			if (!statusEl) return;
			if (global.location.protocol === "file:") {
				statusEl.className = "status-good";
				statusEl.textContent = "✔ 当前正在本地文件模式运行（推荐离线使用以保障私钥安全）";
			} else {
				statusEl.className = "status-warn";
				statusEl.textContent = "⚠ 当前通过网络协议运行，建议将本工具保存到本地后断网离线打开";
			}
		},

		checkTestnetMode: function () {
			var params = getQueryString();
			if (params.testnet === "true" || params.testnet === "1") {
				var banner = document.getElementById("testnet");
				banner.textContent = MESSAGES.testnetActivated;
				banner.style.display = "block";
				Bitcoin.Address.networkVersion = 0x6F;
				Bitcoin.ECKey.privateKeyPrefix = 0xEF;
			}
		},

		init: function () {
			var passphraseInput = document.getElementById("brainpassphrase");
			var confirmInput = document.getElementById("brainpassphraseconfirm");
			var showCheckbox = document.getElementById("brainpassphraseshow");
			var viewButton = document.getElementById("brainview");
			var printButton = document.getElementById("brainprint");
			var warningEl = document.getElementById("brainwarning");

			warningEl.textContent = MESSAGES.passphraseWarning;

			function handleEnter(event) {
				if (event.key === "Enter" || event.keyCode === 13) {
					BrainWallet.view();
				}
			}

			passphraseInput.addEventListener("focus", function () { this.select(); });
			confirmInput.addEventListener("focus", function () { this.select(); });
			passphraseInput.addEventListener("keypress", handleEnter);
			confirmInput.addEventListener("keypress", handleEnter);

			showCheckbox.addEventListener("change", function () {
				BrainWallet.showToggle(this.checked);
			});

			viewButton.addEventListener("click", function () {
				BrainWallet.view();
			});

			printButton.addEventListener("click", function () {
				global.print();
			});

			BrainWallet.checkTestnetMode();
			BrainWallet.updateProtocolStatus();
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
