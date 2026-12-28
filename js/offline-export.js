/**
 * 离线单文件版 (.html) 打包导出模块
 * 将页面引用的所有本地 CSS 与 JS（含 lib/ 全部依赖）内联为单个独立 HTML 文件，
 * 避免 Chrome「另存为单页 (.mhtml)」因沙箱限制导致脚本无法运行的问题。
 */
(function (global) {
	var DOWNLOAD_FILENAME = "BitcoinBrainWallet-offline.html";

	var ALLOWED_STYLESHEETS = {
		"css/style.css": true
	};

	var ALLOWED_SCRIPTS = {
		"lib/crypto-js/crypto.js": true,
		"lib/crypto-js/sha256.js": true,
		"lib/crypto-js/pbkdf2.js": true,
		"lib/crypto-js/hmac.js": true,
		"lib/crypto-js/aes.js": true,
		"lib/crypto-js/blockmodes.js": true,
		"lib/crypto-js/ripemd160.js": true,
		"lib/securerandom.js": true,
		"lib/ellipticcurve.js": true,
		"lib/secrets.js": true,
		"lib/biginteger.js": true,
		"lib/qrcode.js": true,
		"lib/bitcoinjs/bitcoin.js": true,
		"lib/bitcoinjs/base58.js": true,
		"lib/bitcoinjs/address.js": true,
		"lib/bitcoinjs/ecdsa.js": true,
		"lib/bitcoinjs/eckey.js": true,
		"lib/bitcoinjs/util.js": true,
		"lib/scrypt.js": true,
		"js/i18n.js": true,
		"js/entropy.js": true,
		"js/bech32.js": true,
		"js/qrcode-helper.js": true,
		"js/brainwallet.js": true,
		"js/tx-signer.js": true,
		"js/tx-ui.js": true
	};

	var FALLBACK_MESSAGES = {
		downloadOffline: "下载离线单文件版 (.html)",
		exporting: "正在打包离线版...",
		exportFileProtocolAlert:
			"当前处于本地 file:// 文件模式，浏览器安全策略会阻止读取同级脚本文件进行打包。\n\n" +
			"• 如需下载单文件离线版 (.html)，请通过 GitHub Pages（或本地 HTTP 服务）打开本页面后点击此按钮。\n" +
			"• 当前本地目录中的 index.html 本身已可直接断网离线使用。",
		exportFailedPrefix: "打包离线单文件失败：",
		exportFetchFailed: "加载资源失败"
	};

	function t(key) {
		if (global.I18n && typeof global.I18n.t === "function") {
			return global.I18n.t(key);
		}
		return FALLBACK_MESSAGES[key] || key;
	}

	function escapeClosingTag(text, tagName) {
		var re = new RegExp("</(" + tagName + ")", "gi");
		if (tagName === "style") {
			return text.replace(re, "\\3c /$1");
		}
		return text.replace(re, "<\\/$1");
	}

	function fetchText(url) {
		return global.fetch(url, {
			cache: "no-cache",
			credentials: "omit",
			referrerPolicy: "no-referrer"
		}).then(function (response) {
			if (!response.ok) {
				throw new Error(t("exportFetchFailed") + " (" + response.status + "): " + url);
			}
			return response.text();
		});
	}

	function stripForeignInjectedNodes(root) {
		// 彻底剥离浏览器扩展或外部脚本向 <head> / <body> 注入的任意陌生节点，防止被打包进离线单文件钱包
		var forbidden = root.querySelectorAll("iframe, object, embed, base, noscript");
		for (var f = 0; f < forbidden.length; f++) {
			if (forbidden[f].parentNode) forbidden[f].parentNode.removeChild(forbidden[f]);
		}

		var head = root.querySelector("head");
		if (head) {
			var headChildren = Array.prototype.slice.call(head.children);
			for (var h = 0; h < headChildren.length; h++) {
				var el = headChildren[h];
				var tag = el.tagName ? el.tagName.toUpperCase() : "";
				if (tag === "META" || tag === "TITLE") continue;
				if (tag === "LINK" && el.getAttribute("rel") === "stylesheet" && ALLOWED_STYLESHEETS[el.getAttribute("href")]) {
					continue;
				}
				head.removeChild(el);
			}
		}

		var body = root.querySelector("body");
		if (body) {
			var bodyChildren = Array.prototype.slice.call(body.children);
			for (var b = 0; b < bodyChildren.length; b++) {
				var bEl = bodyChildren[b];
				var bTag = bEl.tagName ? bEl.tagName.toUpperCase() : "";
				if (bEl.id === "main" || bEl.id === "frameguard") continue;
				if (bTag === "SCRIPT" && ALLOWED_SCRIPTS[bEl.getAttribute("src")]) {
					continue;
				}
				body.removeChild(bEl);
			}
		}

		// 剥离 #main 内部可能被扩展注入的陌生 <script> / <style> / <link>
		var mainEl = root.querySelector("#main");
		if (mainEl) {
			var rogueInMain = mainEl.querySelectorAll("script, style, link");
			for (var r = 0; r < rogueInMain.length; r++) {
				if (rogueInMain[r].parentNode) rogueInMain[r].parentNode.removeChild(rogueInMain[r]);
			}
		}
	}

	function sanitizeClone(root) {
		stripForeignInjectedNodes(root);

		root.setAttribute("data-standalone", "true");
		root.setAttribute("lang", "zh-CN");
		root.setAttribute("dir", "ltr");

		var titleEl = root.querySelector("title");
		if (titleEl) {
			titleEl.textContent = "比特币脑钱包 - BitcoinBrainWallet";
		}

		var frameGuard = root.querySelector("#frameguard");
		if (frameGuard) {
			frameGuard.style.display = "none";
			frameGuard.setAttribute("style", "display: none;");
		}
		var mainWrap = root.querySelector("#main");
		if (mainWrap) {
			mainWrap.removeAttribute("style");
		}

		var langBar = root.querySelector(".lang-bar");
		if (langBar) {
			langBar.classList.remove("is-lang-compact");
		}

		var langButtons = root.querySelectorAll(".lang-btn[data-lang]");
		for (var b = 0; b < langButtons.length; b++) {
			var isZh = langButtons[b].getAttribute("data-lang") === "zh";
			if (isZh) {
				langButtons[b].classList.add("active");
				langButtons[b].setAttribute("aria-pressed", "true");
			} else {
				langButtons[b].classList.remove("active");
				langButtons[b].setAttribute("aria-pressed", "false");
			}
		}

		var langCycleBtn = root.querySelector("#langcyclebtn");
		if (langCycleBtn) {
			var defaultCycleLabel = "当前语言：中文（点击切换至 English）";
			langCycleBtn.classList.remove("is-spinning");
			langCycleBtn.setAttribute("data-lang", "zh");
			langCycleBtn.setAttribute("title", defaultCycleLabel);
			langCycleBtn.setAttribute("aria-label", defaultCycleLabel);
		}
		var langCycleFlag = root.querySelector("#langcycleflag");
		var zhFlagSvg = root.querySelector('#langswitcher .lang-btn[data-lang="zh"] .flag-icon');
		if (langCycleFlag && zhFlagSvg) {
			while (langCycleFlag.firstChild) {
				langCycleFlag.removeChild(langCycleFlag.firstChild);
			}
			langCycleFlag.appendChild(zhFlagSvg.cloneNode(true));
		}

		var passphraseInput = root.querySelector("#brainpassphrase");
		if (passphraseInput) {
			passphraseInput.value = "";
			passphraseInput.setAttribute("value", "");
			passphraseInput.setAttribute("type", "text");
			passphraseInput.setAttribute("placeholder", "请输入至少 25 个字符的高随机性口令（支持中英文、数字与符号）");
		}

		var confirmInput = root.querySelector("#brainpassphraseconfirm");
		if (confirmInput) {
			confirmInput.value = "";
			confirmInput.setAttribute("value", "");
			confirmInput.classList.add("hidden-row");
		}

		var confirmLabel = root.querySelector("#brainlabelconfirm");
		if (confirmLabel) {
			confirmLabel.classList.add("hidden-row");
		}

		var confirmRow = root.querySelector("#brainconfirmrow");
		if (confirmRow) {
			confirmRow.classList.add("is-hidden");
		}

		var showCheckbox = root.querySelector("#brainpassphraseshow");
		if (showCheckbox) {
			showCheckbox.checked = true;
			showCheckbox.setAttribute("checked", "");
		}

		var compressedCheckbox = root.querySelector("#braincompressed");
		if (compressedCheckbox) {
			compressedCheckbox.checked = true;
			compressedCheckbox.setAttribute("checked", "");
		}

		var compressedHint = root.querySelector("#braincompressedhint");
		if (compressedHint) {
			compressedHint.textContent = "";
			compressedHint.style.display = "none";
			compressedHint.setAttribute("style", "display: none;");
		}

		var segwitBlock = root.querySelector("#brainsegwitblock");
		if (segwitBlock) {
			segwitBlock.classList.remove("segwit-unavailable");
		}

		var keyArea = root.querySelector("#brainkeyarea");
		if (keyArea) {
			keyArea.classList.remove("visible");
		}

		var clearTextIds = [
			"brainwarning",
			"brainbtcaddress",
			"brainbtcsegwitaddress",
			"brainsegwitnote",
			"brainbtcprivwif",
			"protocolstatus"
		];
		for (var i = 0; i < clearTextIds.length; i++) {
			var el = root.querySelector("#" + clearTextIds[i]);
			if (el) {
				el.textContent = "";
				if (clearTextIds[i] === "protocolstatus") {
					el.className = "";
				}
				if (clearTextIds[i] === "brainsegwitnote") {
					el.className = "key-note";
				}
			}
		}

		// 重置网络模式回到默认「主网 BTC」
		var bodyEl = root.querySelector("body");
		if (bodyEl) bodyEl.classList.remove("is-testnet");
		var testnetBanner = root.querySelector("#testnet");
		if (testnetBanner) {
			testnetBanner.style.display = "none";
			testnetBanner.setAttribute("style", "display: none;");
		}
		var netMainBtn = root.querySelector("#netbtnmainnet");
		var netFaucetBtn = root.querySelector("#netbtnfaucet");
		if (netMainBtn) { netMainBtn.classList.add("active"); netMainBtn.setAttribute("aria-pressed", "true"); }
		if (netFaucetBtn) { netFaucetBtn.classList.remove("active"); netFaucetBtn.setAttribute("aria-pressed", "false"); }
		var chainBtns = root.querySelectorAll("#faucetchainbar .faucet-chain-btn[data-chain]");
		for (var cbIdx = 0; cbIdx < chainBtns.length; cbIdx++) {
			var isDef = chainBtns[cbIdx].getAttribute("data-chain") === "testnet4";
			if (isDef) chainBtns[cbIdx].classList.add("active");
			else chainBtns[cbIdx].classList.remove("active");
			chainBtns[cbIdx].setAttribute("aria-pressed", isDef ? "true" : "false");
		}
		var faucetLinksEl = root.querySelector("#faucetlinks");
		if (faucetLinksEl) faucetLinksEl.innerHTML = "";
		var prepFillBrain = root.querySelector("#txprepfillbrain");
		if (prepFillBrain) {
			prepFillBrain.style.display = "none";
			prepFillBrain.setAttribute("style", "display: none;");
		}

		// 重置节点下拉框与手动广播链接回到主网默认选项（防止在测试网下导出离线包时残留测试网 URL）
		var prepNodeSel = root.querySelector("#txprepnode");
		if (prepNodeSel) {
			prepNodeSel.innerHTML =
				'<option value="mempool">mempool.space</option>' +
				'<option value="blockstream">blockstream.info</option>' +
				'<option value="blockchain">blockchain.com</option>' +
				'<option value="blockchair">blockchair.com</option>';
			prepNodeSel.value = "mempool";
		}
		var broadNodeSel = root.querySelector("#txbroadcastnode");
		if (broadNodeSel) {
			broadNodeSel.innerHTML =
				'<option value="mempool">mempool.space (API)</option>' +
				'<option value="blockstream">blockstream.info (API)</option>' +
				'<option value="blockchain">blockchain.com (API)</option>' +
				'<option value="blockchair">blockchair.com (API)</option>';
			broadNodeSel.value = "mempool";
		}
		var mainLinks = [
			{ id: "#txlinkmempool", href: "https://mempool.space/tx/push", text: "mempool.space ↗" },
			{ id: "#txlinkblockstream", href: "https://blockstream.info/tx/push", text: "blockstream.info ↗" },
			{ id: "#txlinkblockchain", href: "https://www.blockchain.com/explorer/assets/btc/broadcast-transaction", text: "blockchain.com ↗" },
			{ id: "#txlinkblockchair", href: "https://blockchair.com/broadcast", text: "blockchair.com ↗" }
		];
		for (var ml = 0; ml < mainLinks.length; ml++) {
			var mlEl = root.querySelector(mainLinks[ml].id);
			if (mlEl) {
				mlEl.setAttribute("href", mainLinks[ml].href);
				mlEl.textContent = mainLinks[ml].text;
				mlEl.removeAttribute("style");
				if (mlEl.previousElementSibling && mlEl.previousElementSibling.tagName === "SPAN") {
					mlEl.previousElementSibling.removeAttribute("style");
				}
			}
		}

		// 重置单位切换与金额汇总栏（防止用户交易金额隐私残留在导出的离线 HTML 中）
		var unitBtcBtn = root.querySelector("#txunitbtc");
		var unitSatBtn = root.querySelector("#txunitsat");
		if (unitBtcBtn) { unitBtcBtn.classList.add("active"); unitBtcBtn.setAttribute("aria-pressed", "true"); }
		if (unitSatBtn) { unitSatBtn.classList.remove("active"); unitSatBtn.setAttribute("aria-pressed", "false"); }
		var summaryDefaults = {
			txprepsumin: "0 BTC",
			txprepsumout: "0 BTC",
			txprepsumfee: "0 sat",
			txprepsumsize: "~110 vB · 0 sat/vB",
			txsuminput: "0 BTC",
			txsumoutput: "0 BTC",
			txsumfee: "0 sat",
			txsumsize: "~110 vB · 0 sat/vB"
		};
		for (var sumId in summaryDefaults) {
			if (!Object.prototype.hasOwnProperty.call(summaryDefaults, sumId)) continue;
			var sumEl = root.querySelector("#" + sumId);
			if (sumEl) {
				sumEl.textContent = summaryDefaults[sumId];
				sumEl.className = "tx-sum-val";
			}
		}

		var clearHtmlIds = ["brainqrcodepublic", "brainqrcodesegwit", "brainqrcodeprivate"];
		for (var j = 0; j < clearHtmlIds.length; j++) {
			var qrEl = root.querySelector("#" + clearHtmlIds[j]);
			if (qrEl) {
				qrEl.innerHTML = "";
			}
		}

		var entropyCard = root.querySelector("#brainentropy");
		if (entropyCard) {
			entropyCard.className = "entropy-card level-empty";
			entropyCard.setAttribute("class", "entropy-card level-empty");
		}
		var entropyPowExp = root.querySelector("#entropypowexp");
		if (entropyPowExp) entropyPowExp.textContent = "0";
		var entropyBits = root.querySelector("#entropybits");
		if (entropyBits) entropyBits.textContent = "0";
		var entropyPct = root.querySelector("#entropypct");
		if (entropyPct) entropyPct.textContent = "0%";
		var entropyFill = root.querySelector("#entropybarfill");
		if (entropyFill) {
			entropyFill.style.width = "0%";
			entropyFill.removeAttribute("style");
		}
		var entropyProgress = root.querySelector("#entropyprogressbar");
		if (entropyProgress) entropyProgress.setAttribute("aria-valuenow", "0");

		var entropyClearIds = [
			"entropybadge",
			"entropystatlen",
			"entropystatunique",
			"entropystatpool",
			"entropystatpenalty",
			"entropystatcapped",
			"entropyhint"
		];
		for (var e = 0; e < entropyClearIds.length; e++) {
			var eEl = root.querySelector("#" + entropyClearIds[e]);
			if (eEl) {
				eEl.textContent = "";
				if (entropyClearIds[e] === "entropystatpenalty" || entropyClearIds[e] === "entropystatcapped") {
					eEl.style.display = "none";
					eEl.setAttribute("style", "display: none;");
				}
				if (entropyClearIds[e] === "entropystatlen") {
					eEl.classList.remove("warn");
				}
				if (entropyClearIds[e] === "entropyhint") {
					eEl.className = "entropy-hint";
					eEl.setAttribute("class", "entropy-hint");
				}
			}
		}

		var poolIds = [
			"entropypoollower",
			"entropypoolupper",
			"entropypooldigit",
			"entropypoolsymbol",
			"entropypoolunicode"
		];
		for (var p = 0; p < poolIds.length; p++) {
			var pEl = root.querySelector("#" + poolIds[p]);
			if (pEl) pEl.classList.remove("active");
		}

		var copyButtons = root.querySelectorAll(".btn-copy[data-copy-target]");
		for (var cb = 0; cb < copyButtons.length; cb++) {
			copyButtons[cb].classList.remove("copied");
			var cbLabel = copyButtons[cb].querySelector ? copyButtons[cb].querySelector(".btn-copy-label") : null;
			if (cbLabel) {
				cbLabel.textContent = "复制";
			}
		}

		// 重置标签页回到默认「脑钱包」并彻底清空离线签名与广播区域数据
		var brainArea = root.querySelector("#brainarea");
		if (brainArea) brainArea.classList.remove("tab-hidden");
		var txArea = root.querySelector("#txarea");
		if (txArea) txArea.classList.add("tab-hidden");
		var tabBrain = root.querySelector("#tabbrainwallet");
		if (tabBrain) {
			tabBrain.classList.add("active");
			tabBrain.setAttribute("aria-selected", "true");
		}
		var tabTx = root.querySelector("#tabtxsigner");
		if (tabTx) {
			tabTx.classList.remove("active");
			tabTx.setAttribute("aria-selected", "false");
		}

		// 重置三步子视图回到默认「② 离线确认与签名」并收起高级手动面板
		var stepPrepBtn = root.querySelector("#txstepbtnprep");
		var stepSignBtn = root.querySelector("#txstepbtnsign");
		var stepBroadBtn = root.querySelector("#txstepbtnbroad");
		if (stepPrepBtn) { stepPrepBtn.classList.remove("active"); stepPrepBtn.setAttribute("aria-selected", "false"); }
		if (stepSignBtn) { stepSignBtn.classList.add("active"); stepSignBtn.setAttribute("aria-selected", "true"); }
		if (stepBroadBtn) { stepBroadBtn.classList.remove("active"); stepBroadBtn.setAttribute("aria-selected", "false"); }

		var panelPrep = root.querySelector("#txpanelprep");
		var panelSign = root.querySelector("#txpanelsign");
		var panelBroad = root.querySelector("#txpanelbroad");
		if (panelPrep) panelPrep.classList.add("tx-step-hidden");
		if (panelSign) panelSign.classList.remove("tx-step-hidden");
		if (panelBroad) panelBroad.classList.add("tx-step-hidden");

		var manualToggle = root.querySelector("#txmanualtoggle");
		var manualBody = root.querySelector("#txmanualbody");
		if (manualToggle) {
			manualToggle.classList.remove("is-open");
			manualToggle.setAttribute("aria-expanded", "false");
		}
		if (manualBody) manualBody.classList.add("is-collapsed");

		var helpModal = root.querySelector("#txhelpmodal");
		if (helpModal) {
			helpModal.style.display = "none";
			helpModal.setAttribute("style", "display: none;");
		}

		var txPrepAddr = root.querySelector("#txprepaddr");
		if (txPrepAddr) { txPrepAddr.value = ""; txPrepAddr.setAttribute("value", ""); }
		var txPrepFee = root.querySelector("#txprepfeerate");
		if (txPrepFee) { txPrepFee.value = "10"; txPrepFee.setAttribute("value", "10"); }
		var txPrepRbf = root.querySelector("#txpreprbf");
		if (txPrepRbf) { txPrepRbf.checked = true; txPrepRbf.setAttribute("checked", ""); }
		var txPrepBillRes = root.querySelector("#txprepbillresult");
		if (txPrepBillRes) txPrepBillRes.classList.remove("visible");

		var txImportInput = root.querySelector("#tximportbillinput");
		if (txImportInput) { txImportInput.value = ""; txImportInput.textContent = ""; }
		var txHighFeeAck = root.querySelector("#txhighfeeack");
		if (txHighFeeAck) { txHighFeeAck.checked = false; txHighFeeAck.removeAttribute("checked"); }
		var txHighFeeGate = root.querySelector("#txhighfeegate");
		if (txHighFeeGate) { txHighFeeGate.style.display = "none"; txHighFeeGate.setAttribute("style", "display: none;"); }
		var txSignBtn = root.querySelector("#txsignbtn");
		if (txSignBtn) { txSignBtn.disabled = false; txSignBtn.removeAttribute("disabled"); }
		var txPrepFetchBtn = root.querySelector("#txprepfetchbtn");
		if (txPrepFetchBtn) { txPrepFetchBtn.disabled = false; txPrepFetchBtn.removeAttribute("disabled"); }
		var txPrepFetchLbl = root.querySelector("#txprepfetchlabel");
		if (txPrepFetchLbl) { txPrepFetchLbl.textContent = "查询可花收款记录"; }
		var txPrepSelectAll = root.querySelector("#txprepselectall");
		if (txPrepSelectAll) {
			txPrepSelectAll.textContent = "全选全部余额";
			txPrepSelectAll.classList.remove("is-deselect");
			txPrepSelectAll.setAttribute("aria-pressed", "false");
			txPrepSelectAll.removeAttribute("style");
		}
		var txBroadBtn = root.querySelector("#txbroadcastbtn");
		if (txBroadBtn) { txBroadBtn.disabled = false; txBroadBtn.removeAttribute("disabled"); }
		var txBroadLbl = root.querySelector("#txbroadcastbtnlabel");
		if (txBroadLbl) { txBroadLbl.textContent = "广播到主网 BTC（真实交易）"; }

		var txWif = root.querySelector("#txwif");
		if (txWif) {
			txWif.value = "";
			txWif.setAttribute("value", "");
			txWif.setAttribute("type", "password");
		}
		var txWifShow = root.querySelector("#txwifshow");
		if (txWifShow) {
			txWifShow.checked = false;
			txWifShow.removeAttribute("checked");
		}
		var txRbf = root.querySelector("#txrbf");
		if (txRbf) {
			txRbf.checked = true;
			txRbf.setAttribute("checked", "");
		}
		var txFeeRate = root.querySelector("#txtargetfeerate");
		if (txFeeRate) {
			txFeeRate.value = "10";
			txFeeRate.setAttribute("value", "10");
		}
		var txBroadcastHex = root.querySelector("#txbroadcasthex");
		if (txBroadcastHex) {
			txBroadcastHex.value = "";
			txBroadcastHex.textContent = "";
		}
		var txResultArea = root.querySelector("#txresultarea");
		if (txResultArea) {
			txResultArea.classList.remove("visible");
		}

		var txHideIds = [
			"brainweakwarn",
			"txpreputxobox",
			"txpreputxometa",
			"txprepbuilder",
			"txprepfees",
			"txpreperror",
			"txprephighfeewarn",
			"txprepbuilderr",
			"tximportstatus",
			"txconfirmcard",
			"txreusewarn",
			"txsafetywarn",
			"txerror",
			"txderivedinfo",
			"txbroadcastpreview",
			"txbroadcastresult"
		];
		for (var hd = 0; hd < txHideIds.length; hd++) {
			var hdEl = root.querySelector("#" + txHideIds[hd]);
			if (hdEl) {
				hdEl.style.display = "none";
				hdEl.setAttribute("style", "display: none;");
			}
		}

		var txClearHtmlIds = [
			"txpreputxolist",
			"txprepoutlist",
			"txprepbillqr",
			"txderivedinfo",
			"txconfirmcard",
			"txinputslist",
			"txoutputslist",
			"txsignedqr",
			"txbroadcastpreview",
			"txbroadcastresult"
		];
		for (var th = 0; th < txClearHtmlIds.length; th++) {
			var thEl = root.querySelector("#" + txClearHtmlIds[th]);
			if (thEl) {
				thEl.innerHTML = "";
			}
		}

		var txClearTextIds = [
			"brainweakwarn",
			"txprepenv",
			"txprepfees",
			"txpreperror",
			"txpreputxometa",
			"txprephighfeewarn",
			"txprepbuilderr",
			"txprepbilljson",
			"txprepbillqrmeta",
			"tximportstatus",
			"txreusewarn",
			"txsafetywarn",
			"txhighfeemsg",
			"txerror",
			"txsignedtxid",
			"txsignedhex",
			"txsignedjson",
			"txsignedmeta",
			"txsignedqrmeta",
			"txbroadcastenv"
		];
		for (var tt = 0; tt < txClearTextIds.length; tt++) {
			var ttEl = root.querySelector("#" + txClearTextIds[tt]);
			if (ttEl) {
				ttEl.textContent = "";
			}
		}

		var downloadBtn = root.querySelector("#downloadoffline");
		if (downloadBtn && downloadBtn.parentNode) {
			downloadBtn.parentNode.removeChild(downloadBtn);
		}
		var forceRefreshBtn = root.querySelector("#forcerefreshbtn");
		if (forceRefreshBtn && forceRefreshBtn.parentNode) {
			forceRefreshBtn.parentNode.removeChild(forceRefreshBtn);
		}
	}

	function buildStandaloneHtml() {
		var clone = document.documentElement.cloneNode(true);
		sanitizeClone(clone);

		var styleLinks = Array.prototype.slice.call(
			clone.querySelectorAll('link[rel="stylesheet"][href]')
		);
		var scriptTags = Array.prototype.slice.call(
			clone.querySelectorAll("script[src]")
		);

		var tasks = [];

		styleLinks.forEach(function (linkEl) {
			var href = linkEl.getAttribute("href");
			if (!ALLOWED_STYLESHEETS[href]) {
				if (linkEl.parentNode) linkEl.parentNode.removeChild(linkEl);
				return;
			}
			tasks.push(
				fetchText(href).then(function (cssText) {
					var styleEl = document.createElement("style");
					styleEl.setAttribute("data-source", href);
					styleEl.textContent = "\n" + escapeClosingTag(cssText, "style") + "\n";
					linkEl.parentNode.replaceChild(styleEl, linkEl);
				})
			);
		});

		scriptTags.forEach(function (scriptEl) {
			var src = scriptEl.getAttribute("src");
			if (scriptEl.getAttribute("data-offline-exclude") === "true" || !ALLOWED_SCRIPTS[src]) {
				if (scriptEl.parentNode) scriptEl.parentNode.removeChild(scriptEl);
				return;
			}
			tasks.push(
				fetchText(src).then(function (jsText) {
					var inlineScript = document.createElement("script");
					inlineScript.setAttribute("data-source", src);
					inlineScript.textContent = "\n" + escapeClosingTag(jsText, "script") + "\n";
					scriptEl.parentNode.replaceChild(inlineScript, scriptEl);
				})
			);
		});

		return Promise.all(tasks).then(function () {
			var finalHtml = "<!DOCTYPE html>\n" + clone.outerHTML;
			// 导出前自检断言：严防任何当前页面中的口令、WIF 私钥或测试网 DOM 状态泄漏至离线单文件
			var liveSecretIds = ["brainpassphrase", "brainpassphraseconfirm", "txwif", "brainbtcprivwif"];
			for (var si = 0; si < liveSecretIds.length; si++) {
				var sEl = document.getElementById(liveSecretIds[si]);
				if (!sEl) continue;
				var sVal = String((sEl.value !== undefined ? sEl.value : sEl.textContent) || "").trim();
				if (sVal.length >= 8 && finalHtml.indexOf(sVal) !== -1) {
					throw new Error("Offline export aborted: sensitive secret residue detected");
				}
			}
			var domOnly = finalHtml.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
			if (domOnly.indexOf('class="is-testnet"') !== -1 || domOnly.indexOf('data-standalone="true"') === -1) {
				throw new Error("Offline export aborted: standalone Mainnet integrity check failed");
			}
			return finalHtml;
		});
	}

	function triggerDownload(htmlContent, filename) {
		var blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
		var url = global.URL.createObjectURL(blob);
		var a = document.createElement("a");
		a.href = url;
		a.download = filename;
		a.style.display = "none";
		document.body.appendChild(a);
		a.click();
		setTimeout(function () {
			if (a.parentNode) {
				a.parentNode.removeChild(a);
			}
			global.URL.revokeObjectURL(url);
		}, 1000);
	}

	function setButtonLabel(button, text) {
		if (!button) return;
		var labelEl = button.querySelector ? (button.querySelector("#downloadofflinelabel") || button.querySelector("[data-i18n]")) : null;
		if (labelEl) {
			labelEl.textContent = text;
		} else {
			button.textContent = text;
		}
	}

	var OfflineExport = {
		filename: DOWNLOAD_FILENAME,
		buildStandaloneHtml: buildStandaloneHtml,

		download: function (button) {
			if (global.location.protocol === "file:") {
				global.alert(t("exportFileProtocolAlert"));
				return;
			}

			if (button) {
				button.disabled = true;
				setButtonLabel(button, t("exporting"));
			}

			buildStandaloneHtml()
				.then(function (html) {
					triggerDownload(html, DOWNLOAD_FILENAME);
				})
				.catch(function (err) {
					global.alert(t("exportFailedPrefix") + (err && err.message ? err.message : String(err)));
				})
				.then(function () {
					if (button) {
						button.disabled = false;
						setButtonLabel(button, t("downloadOffline"));
					}
				});
		},

		init: function () {
			try {
				if (global.top && global.self && global.self !== global.top) return;
			} catch (e) {
				return;
			}
			var btn = document.getElementById("downloadoffline");
			if (!btn) return;
			if (document.documentElement.getAttribute("data-standalone") === "true") {
				btn.style.display = "none";
				return;
			}
			btn.addEventListener("click", function () {
				OfflineExport.download(btn);
			});
		}
	};

	global.OfflineExport = OfflineExport;

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", OfflineExport.init);
	} else {
		OfflineExport.init();
	}
})(window);
