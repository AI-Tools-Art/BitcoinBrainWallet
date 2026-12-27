/**
 * 离线交易签名 & 链上广播界面控制模块（三步气隙工作流）
 * ① 联网准备账单（仅公开地址查询可花记录并打包 JSON + 二维码，绝不接触私钥）
 * ② 离线确认与签名（支持一键导入账单并展示银行转账风确认卡，或展开高级手动填写；遵循中本聪一址一用全额转出原则；异常高矿工费强制拦截确认）
 * ③ 链上广播（仅联网设备粘贴 Raw TX Hex，离线预解析核对 TXID 后主动广播）
 */
(function (global) {
	var API_NODES = {
		mempool: {
			kind: "esplora",
			label: "mempool.space",
			mainnetBase: "https://mempool.space/api",
			testnetBase: "https://mempool.space/testnet/api",
			testnet4Base: "https://mempool.space/testnet4/api",
			signetBase: "https://mempool.space/signet/api",
			mainnetExplorer: "https://mempool.space/tx/",
			testnetExplorer: "https://mempool.space/testnet/tx/",
			testnet4Explorer: "https://mempool.space/testnet4/tx/",
			signetExplorer: "https://mempool.space/signet/tx/",
			mainnetPush: "https://mempool.space/tx/push",
			testnetPush: "https://mempool.space/testnet/tx/push",
			testnet4Push: "https://mempool.space/testnet4/tx/push",
			signetPush: "https://mempool.space/signet/tx/push"
		},
		blockstream: {
			kind: "esplora",
			label: "blockstream.info",
			mainnetBase: "https://blockstream.info/api",
			testnetBase: "https://blockstream.info/testnet/api",
			mainnetExplorer: "https://blockstream.info/tx/",
			testnetExplorer: "https://blockstream.info/testnet/tx/",
			mainnetPush: "https://blockstream.info/tx/push",
			testnetPush: "https://blockstream.info/testnet/tx/push"
		},
		blockchain: {
			kind: "blockchain",
			label: "blockchain.com",
			mainnetBase: "https://blockchain.info",
			testnetBase: "https://testnet.blockchain.info",
			mainnetExplorer: "https://www.blockchain.com/explorer/transactions/btc/",
			testnetExplorer: "https://www.blockchain.com/explorer/transactions/btc-testnet/",
			mainnetPush: "https://www.blockchain.com/explorer/assets/btc/broadcast-transaction",
			testnetPush: "https://www.blockchain.com/explorer/assets/btc-testnet/broadcast-transaction"
		},
		blockchair: {
			kind: "blockchair",
			label: "blockchair.com",
			mainnetBase: "https://api.blockchair.com/bitcoin",
			testnetBase: "https://api.blockchair.com/bitcoin/testnet",
			mainnetExplorer: "https://blockchair.com/bitcoin/transaction/",
			testnetExplorer: "https://blockchair.com/bitcoin/testnet/transaction/",
			mainnetPush: "https://blockchair.com/broadcast",
			testnetPush: "https://blockchair.com/broadcast"
		},
		mutinynet: {
			kind: "esplora",
			label: "mutinynet.com",
			mutinynetBase: "https://mutinynet.com/api",
			mutinynetExplorer: "https://mutinynet.com/tx/",
			mutinynetPush: "https://mutinynet.com/tx/push"
		}
	};

	function getTestChain() {
		if (global.BrainWallet && typeof global.BrainWallet.getTestChain === "function") {
			return global.BrainWallet.getTestChain();
		}
		return "testnet4";
	}

	var MAINNET_PROVIDER_KEYS = {
		mempool: true,
		blockstream: true,
		blockchain: true,
		blockchair: true
	};

	function isTestnetUrl(urlStr) {
		var lower = String(urlStr || "").toLowerCase();
		return (
			lower.indexOf("testnet") !== -1 ||
			lower.indexOf("signet") !== -1 ||
			lower.indexOf("mutinynet") !== -1 ||
			lower.indexOf("btc-testnet") !== -1
		);
	}

	function assertEndpointMatchesNetwork(ep, testnet) {
		if (!ep || !ep.base || !ep.explorer || !ep.push) {
			throw new Error("Invalid API endpoint configuration");
		}
		var urls = [ep.base, ep.explorer, ep.push];
		for (var i = 0; i < urls.length; i++) {
			var u = String(urls[i]);
			if (u.indexOf("https://") !== 0) {
				throw new Error("Insecure API endpoint URL: " + u);
			}
			var looksTest = isTestnetUrl(u);
			if (!testnet && looksTest) {
				throw new Error("Mainnet isolation violation: refused testnet endpoint " + u);
			}
		}
		// 测试网模式下反向断言 API 与浏览器基址绝不误指主网（blockchair 手动广播页 /broadcast 为通用页除外）
		if (testnet && (!isTestnetUrl(ep.base) || !isTestnetUrl(ep.explorer))) {
			throw new Error("Testnet isolation violation: refused mainnet API endpoint");
		}
		return ep;
	}

	function resolveNodeEndpoints(nodeKey, testnet, chain) {
		var activeChain = testnet ? (chain || "testnet3") : "mainnet";
		if (!testnet) {
			var safeMainKey = MAINNET_PROVIDER_KEYS[nodeKey] ? nodeKey : "mempool";
			var mainNode = API_NODES[safeMainKey];
			return assertEndpointMatchesNetwork({
				kind: mainNode.kind,
				base: mainNode.mainnetBase,
				explorer: mainNode.mainnetExplorer,
				push: mainNode.mainnetPush
			}, false);
		}
		if (activeChain === "testnet4") {
			return assertEndpointMatchesNetwork({
				kind: "esplora",
				base: API_NODES.mempool.testnet4Base,
				explorer: API_NODES.mempool.testnet4Explorer,
				push: API_NODES.mempool.testnet4Push
			}, true);
		}
		if (activeChain === "mutinynet") {
			return assertEndpointMatchesNetwork({
				kind: "esplora",
				base: API_NODES.mutinynet.mutinynetBase,
				explorer: API_NODES.mutinynet.mutinynetExplorer,
				push: API_NODES.mutinynet.mutinynetPush
			}, true);
		}
		if (activeChain === "signet") {
			return assertEndpointMatchesNetwork({
				kind: "esplora",
				base: API_NODES.mempool.signetBase,
				explorer: API_NODES.mempool.signetExplorer,
				push: API_NODES.mempool.signetPush
			}, true);
		}
		// testnet3
		var testNode = MAINNET_PROVIDER_KEYS[nodeKey] ? API_NODES[nodeKey] : API_NODES.mempool;
		return assertEndpointMatchesNetwork({
			kind: testNode.kind,
			base: testNode.testnetBase || API_NODES.mempool.testnetBase,
			explorer: testNode.testnetExplorer || API_NODES.mempool.testnetExplorer,
			push: testNode.testnetPush || API_NODES.mempool.testnetPush
		}, true);
	}

	function getActiveNetworkDisplay() {
		if (!isTestnet()) {
			return t("netMainnet");
		}
		var ch = getTestChain();
		if (ch === "mutinynet") return "TESTNET · Mutinynet (30s)";
		if (ch === "testnet3") return "TESTNET · Testnet3";
		if (ch === "signet") return "TESTNET · Signet";
		return "TESTNET · Testnet4";
	}

	function getAvailableProviders() {
		if (!isTestnet()) {
			return [
				{ key: "mempool", prepLabel: "mempool.space", broadLabel: "mempool.space (API)", pushUrl: API_NODES.mempool.mainnetPush },
				{ key: "blockstream", prepLabel: "blockstream.info", broadLabel: "blockstream.info (API)", pushUrl: API_NODES.blockstream.mainnetPush },
				{ key: "blockchain", prepLabel: "blockchain.com", broadLabel: "blockchain.com (API)", pushUrl: API_NODES.blockchain.mainnetPush },
				{ key: "blockchair", prepLabel: "blockchair.com", broadLabel: "blockchair.com (API)", pushUrl: API_NODES.blockchair.mainnetPush }
			];
		}
		var chain = getTestChain();
		if (chain === "testnet4") {
			return [
				{ key: "mempool", prepLabel: "mempool (Testnet4)", broadLabel: "mempool.space Testnet4 (API)", pushUrl: API_NODES.mempool.testnet4Push }
			];
		}
		if (chain === "mutinynet") {
			return [
				{ key: "mutinynet", prepLabel: "mutinynet (30s)", broadLabel: "mutinynet.com Signet (API)", pushUrl: API_NODES.mutinynet.mutinynetPush }
			];
		}
		if (chain === "signet") {
			return [
				{ key: "mempool", prepLabel: "mempool (Signet)", broadLabel: "mempool.space Signet (API)", pushUrl: API_NODES.mempool.signetPush }
			];
		}
		// testnet3
		return [
			{ key: "mempool", prepLabel: "mempool (Testnet3)", broadLabel: "mempool.space Testnet3 (API)", pushUrl: API_NODES.mempool.testnetPush },
			{ key: "blockstream", prepLabel: "blockstream (Testnet3)", broadLabel: "blockstream.info Testnet3 (API)", pushUrl: API_NODES.blockstream.testnetPush },
			{ key: "blockchain", prepLabel: "blockchain (Testnet3)", broadLabel: "blockchain.com Testnet3 (API)", pushUrl: API_NODES.blockchain.testnetPush },
			{ key: "blockchair", prepLabel: "blockchair (Testnet3)", broadLabel: "blockchair.com Testnet3 (API)", pushUrl: API_NODES.blockchair.testnetPush }
		];
	}

	function syncProviderControls() {
		var providers = getAvailableProviders();
		var selects = [
			{ el: document.getElementById("txprepnode"), labelKey: "prepLabel" },
			{ el: document.getElementById("txbroadcastnode"), labelKey: "broadLabel" }
		];
		for (var s = 0; s < selects.length; s++) {
			var sel = selects[s].el;
			if (!sel) continue;
			var prev = sel.value;
			var html = "";
			var hasPrev = false;
			for (var i = 0; i < providers.length; i++) {
				if (providers[i].key === prev) hasPrev = true;
				html += '<option value="' + providers[i].key + '">' + escapeHtml(providers[i][selects[s].labelKey]) + "</option>";
			}
			sel.innerHTML = html;
			sel.value = hasPrev ? prev : providers[0].key;
		}

		// 同步水龙头模式下「填入当前测试网脑钱包地址」快捷按钮显示
		var fillBrainBtn = document.getElementById("txprepfillbrain");
		if (fillBrainBtn) {
			fillBrainBtn.style.display = isTestnet() ? "inline-flex" : "none";
		}
	}

	var ERROR_KEY_MAP = {
		WIF_EMPTY: "txErrWifEmpty",
		WIF_INVALID: "txErrWifInvalid",
		WIF_CHECKSUM: "txErrWifChecksum",
		WIF_NETWORK_MISMATCH: "txErrWifNetwork",
		NO_INPUTS: "txErrNoInputs",
		NO_OUTPUTS: "txErrNoOutputs",
		INVALID_TXID: "txErrInvalidTxid",
		INVALID_VOUT: "txErrInvalidVout",
		DUPLICATE_OUTPOINT: "txErrDuplicateOutpoint",
		INVALID_INPUT_AMOUNT: "txErrInvalidInputAmount",
		INVALID_SCRIPT_TYPE: "txErrInvalidScriptType",
		SEGWIT_REQUIRES_COMPRESSED: "txErrSegwitCompressed",
		ADDRESS_EMPTY: "txErrAddressEmpty",
		ADDRESS_INVALID: "txErrAddressInvalid",
		ADDRESS_NETWORK_MISMATCH: "txErrAddressNetwork",
		PRIVATE_KEY_AS_ADDRESS: "txErrWifInPublicField",
		INVALID_OUTPUT_AMOUNT: "txErrInvalidOutputAmount",
		INVALID_AMOUNT: "txErrInvalidAmount",
		AMOUNT_OVERFLOW: "txErrAmountOverflow",
		INSUFFICIENT_FUNDS: "txErrInsufficientFunds",
		WATCH_ADDRESS_UNSUPPORTED_TYPE: "txErrWatchUnsupported",
		BILL_EMPTY: "txErrBillEmpty",
		BILL_INVALID_JSON: "txErrBillInvalidJson",
		BILL_UNSUPPORTED_FORMAT: "txErrBillUnsupported",
		BILL_TOO_LARGE: "txErrBillTooLarge",
		BILL_TOO_MANY_INPUTS: "txErrBillTooManyInputs",
		BILL_TOO_MANY_OUTPUTS: "txErrBillTooManyOutputs",
		BILL_UNSUPPORTED_CHAIN: "txErrBillUnsupportedChain",
		BILL_NETWORK_MISMATCH: "txErrBillNetwork",
		BILL_CHAIN_MISMATCH: "txErrBillChainMismatch",
		BILL_SCRIPT_MISMATCH: "txErrBillScriptMismatch",
		BILL_KEY_MISMATCH: "txErrBillKeyMismatch",
		BROADCAST_NETWORK_MISMATCH: "txErrBroadcastNetworkMismatch"
	};

	function getDefaultStep() {
		var isStandalone = !!(document.documentElement && document.documentElement.getAttribute("data-standalone") === "true");
		return isStandalone ? "sign" : "prep";
	}

	var currentTab = "brain";
	var currentStep = getDefaultStep(); // "prep" | "sign" | "broad"
	var currentUnit = "btc";  // "btc" | "sat"
	var currentKeyInfo = null;
	var importedFromAddress = "";
	var importedBillMissingFrom = false;
	var lastSignedResult = null;
	var signedTxNetworks = Object.create(null); // rawHex -> { isTestnet, chain }
	var lastBroadcastState = null;
	var loadedFromBrainNotice = false;
	var highFeeBlocked = false;
	var lastHighFeeSig = "";
	var networkEpoch = 0;
	var activeFetchControllers = [];

	// 步骤 ① 观察模式状态
	var prepState = {
		address: "",
		scriptType: "p2wpkh",
		isTestnet: false,
		chain: "mainnet",
		utxos: [], // [{ txid, vout, value, confirmed, checked }]
		lastFees: null,
		lastBillJson: ""
	};

	var copyTimers = [];

	function t(key, params) {
		if (global.I18n && typeof global.I18n.t === "function") {
			return global.I18n.t(key, params);
		}
		return key;
	}

	function isTestnet() {
		var bwTest = (global.BrainWallet && typeof global.BrainWallet.isTestnet === "function")
			? !!global.BrainWallet.isTestnet()
			: null;
		var addrTest = (typeof Bitcoin !== "undefined" && Bitcoin.Address)
			? (Bitcoin.Address.networkVersion === 0x6F)
			: false;
		var keyTest = (typeof Bitcoin !== "undefined" && Bitcoin.ECKey)
			? (Bitcoin.ECKey.privateKeyPrefix === 0xEF)
			: addrTest;
		if (bwTest !== null && (bwTest !== addrTest || bwTest !== keyTest)) {
			if (typeof Bitcoin !== "undefined") {
				if (Bitcoin.Address) Bitcoin.Address.networkVersion = bwTest ? 0x6F : 0x00;
				if (Bitcoin.ECKey) Bitcoin.ECKey.privateKeyPrefix = bwTest ? 0xEF : 0x80;
			}
			return bwTest;
		}
		return bwTest !== null ? bwTest : addrTest;
	}

	function formatError(err, fallbackKey) {
		if (!err) return "";
		var code = err.code || "";
		var key = ERROR_KEY_MAP[code];
		if (key) {
			var maxInputs = (global.TxSigner && global.TxSigner.MAX_BILL_INPUTS) || 200;
			var maxOutputs = (global.TxSigner && global.TxSigner.MAX_BILL_OUTPUTS) || 200;
			var maxBillChars = (global.TxSigner && global.TxSigner.MAX_BILL_JSON_CHARS) || 200000;
			var maxVal = maxInputs;
			if (code === "BILL_TOO_MANY_OUTPUTS") maxVal = maxOutputs;
			else if (code === "BILL_TOO_LARGE") maxVal = maxBillChars.toLocaleString("en-US");
			return t(key, {
				detail: err.detail || "",
				billAddr: err.detail || "",
				max: maxVal
			});
		}
		return t(fallbackKey || "txErrOperationFailed", { detail: err.message || String(err) });
	}

	function escapeHtml(str) {
		return String(str)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#39;");
	}

	function formatSatsDisplay(sats) {
		if (currentUnit === "sat") {
			return sats.toLocaleString("en-US") + " sat";
		}
		return global.TxSigner.formatSatsToBtc(sats) + " BTC";
	}

	function formatSatsForInput(sats) {
		if (currentUnit === "sat") {
			return String(sats);
		}
		return global.TxSigner.formatSatsToBtc(sats);
	}

	function shortenStr(str, head, tail) {
		var s = String(str || "");
		if (s.length <= head + tail + 3) return s;
		return s.slice(0, head) + "..." + s.slice(s.length - tail);
	}

	function copyText(text, button) {
		if (!text) return;
		var doCopy;
		if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === "function") {
			doCopy = global.navigator.clipboard.writeText(text).then(function () { return true; }, function () {
				return fallbackCopy(text);
			});
		} else {
			doCopy = Promise.resolve(fallbackCopy(text));
		}
		doCopy.then(function (ok) {
			if (!ok || !button) return;
			button.classList.add("copied");
			var label = button.querySelector ? button.querySelector(".btn-copy-label") : null;
			if (label) label.textContent = t("copiedBtn");
			if (global.setTimeout) {
				var timer = global.setTimeout(function () {
					button.classList.remove("copied");
					if (label) label.textContent = t("copyBtn");
				}, 1800);
				copyTimers.push(timer);
			}
		});
	}

	function fallbackCopy(text) {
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
			ta.value = "";
			if (ta.parentNode) ta.parentNode.removeChild(ta);
			return !!ok;
		} catch (e) {
			return false;
		}
	}

	function resetCopyButtons() {
		for (var i = 0; i < copyTimers.length; i++) {
			if (global.clearTimeout) global.clearTimeout(copyTimers[i]);
		}
		copyTimers = [];
		var txArea = document.getElementById("txarea");
		if (!txArea || !txArea.querySelectorAll) return;
		var buttons = txArea.querySelectorAll(".btn-copy");
		for (var j = 0; j < buttons.length; j++) {
			buttons[j].classList.remove("copied");
			var label = buttons[j].querySelector ? buttons[j].querySelector(".btn-copy-label") : null;
			if (label) label.textContent = t("copyBtn");
		}
	}

	// ===== 顶层标签页切换 =====
	function switchTab(tabName) {
		var brainArea = document.getElementById("brainarea");
		var txArea = document.getElementById("txarea");
		var tabBrain = document.getElementById("tabbrainwallet");
		var tabTx = document.getElementById("tabtxsigner");
		if (!brainArea || !txArea || !tabBrain || !tabTx) return;

		currentTab = (tabName === "tx") ? "tx" : "brain";
		if (currentTab === "tx") {
			brainArea.classList.add("tab-hidden");
			txArea.classList.remove("tab-hidden");
			tabBrain.classList.remove("active");
			tabBrain.setAttribute("aria-selected", "false");
			tabTx.classList.add("active");
			tabTx.setAttribute("aria-selected", "true");

			var wifInput = document.getElementById("txwif");
			if (wifInput && !String(wifInput.value || "").trim()) {
				loadFromBrainWallet(true);
			}
			updateEnvNotices();
		} else {
			txArea.classList.add("tab-hidden");
			brainArea.classList.remove("tab-hidden");
			tabTx.classList.remove("active");
			tabTx.setAttribute("aria-selected", "false");
			tabBrain.classList.add("active");
			tabBrain.setAttribute("aria-selected", "true");
		}
	}

	// ===== 三步子视图切换（联网准备 / 离线签名 / 链上广播） =====
	function switchStep(stepName) {
		var map = {
			prep: { btn: document.getElementById("txstepbtnprep"), panel: document.getElementById("txpanelprep") },
			sign: { btn: document.getElementById("txstepbtnsign"), panel: document.getElementById("txpanelsign") },
			broad: { btn: document.getElementById("txstepbtnbroad"), panel: document.getElementById("txpanelbroad") }
		};
		if (!map.prep.panel || !map.sign.panel || !map.broad.panel) return;
		currentStep = map[stepName] ? stepName : getDefaultStep();

		for (var k in map) {
			if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
			var isAct = (k === currentStep);
			if (map[k].btn) {
				map[k].btn.classList.toggle("active", isAct);
				map[k].btn.setAttribute("aria-selected", isAct ? "true" : "false");
			}
			if (map[k].panel) {
				map[k].panel.classList.toggle("tx-step-hidden", !isAct);
			}
		}
		updateEnvNotices();
	}

	// ===== 折叠面板（高级手动填写）与图文指引弹窗 =====
	function setManualDrawerOpen(open) {
		var toggleBtn = document.getElementById("txmanualtoggle");
		var body = document.getElementById("txmanualbody");
		if (!toggleBtn || !body) return;
		if (open) {
			body.classList.remove("is-collapsed");
			toggleBtn.setAttribute("aria-expanded", "true");
			toggleBtn.classList.add("is-open");
		} else {
			body.classList.add("is-collapsed");
			toggleBtn.setAttribute("aria-expanded", "false");
			toggleBtn.classList.remove("is-open");
		}
	}

	function openHelpModal() {
		var modal = document.getElementById("txhelpmodal");
		if (modal) modal.style.display = "flex";
	}

	function closeHelpModal() {
		var modal = document.getElementById("txhelpmodal");
		if (modal) modal.style.display = "none";
	}

	// ===== 通用输出地址行（支持步骤 ① 与步骤 ② 复用，均遵循中本聪「一址一用」原则） =====
	function createOutputRow(options) {
		options = options || {};
		var isPrep = !!options.isPrep;
		var row = document.createElement("div");
		row.className = "tx-item-card tx-output-row";
		var unitTag = isPrep ? "BTC" : ((currentUnit === "sat") ? "sat" : "BTC");

		row.innerHTML =
			'<div class="tx-item-top">' +
				'<div class="tx-item-title-wrap">' +
					'<span class="tx-item-index"></span>' +
					'<span class="tx-addr-type-tag" style="display: none;"></span>' +
				'</div>' +
				'<button type="button" class="btn btn-ghost-danger tx-remove-btn">' + escapeHtml(t("txRemoveRow")) + '</button>' +
			'</div>' +
			'<div class="tx-grid-out">' +
				'<div class="tx-field tx-span-addr">' +
					'<label class="tx-sublabel" data-tx-i18n="txOutputAddress">' + escapeHtml(t("txOutputAddress")) + '</label>' +
					'<input type="text" class="text-input tx-mono-input tx-out-addr" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="' + escapeHtml(t("txOutputAddressPlaceholder")) + '" value="' + escapeHtml(options.address || "") + '">' +
				'</div>' +
				'<div class="tx-field tx-span-outamt">' +
					'<div class="tx-sublabel-row">' +
						'<label class="tx-sublabel"><span data-tx-i18n="txOutputAmount">' + escapeHtml(t("txOutputAmount")) + '</span> (<span class="tx-unit-tag">' + unitTag + '</span>)</label>' +
						'<button type="button" class="btn btn-mini tx-fill-rem-btn">' + escapeHtml(t("txFillRemaining")) + '</button>' +
					'</div>' +
					'<input type="text" inputmode="decimal" class="text-input tx-mono-input tx-out-amount" autocomplete="off" placeholder="' + (unitTag === "sat" ? "90000" : "0.0009") + '" value="' + escapeHtml(options.amount || "") + '">' +
				'</div>' +
			'</div>';

		var addrInput = row.querySelector(".tx-out-addr");
		var amtInput = row.querySelector(".tx-out-amount");
		var fillBtn = row.querySelector(".tx-fill-rem-btn");
		var rmBtn = row.querySelector(".tx-remove-btn");

		var onChange = isPrep
			? function () { clearPrepBillResult(); updatePrepSummary(); }
			: updateSummary;
		if (addrInput) {
			addrInput.addEventListener("input", function () {
				var v = String(this.value || "").trim();
				if (v && global.TxSigner && global.TxSigner.looksLikeWif && global.TxSigner.looksLikeWif(v)) {
					this.value = "";
					updateOutputAddrTag(row);
					onChange();
					if (isPrep) {
						showPrepError("txprepbuilderr", t("txErrWifInPublicField"));
					} else {
						showSignError(t("txErrWifInPublicField"));
					}
					return;
				}
				updateOutputAddrTag(row);
				onChange();
			});
		}
		if (amtInput) {
			amtInput.addEventListener("input", onChange);
		}
		if (fillBtn) {
			fillBtn.addEventListener("click", function () {
				if (isPrep) fillPrepRemainingForOutput(row);
				else fillRemainingForOutput(row);
			});
		}
		if (rmBtn) {
			rmBtn.addEventListener("click", function () {
				var list = document.getElementById(isPrep ? "txprepoutlist" : "txoutputslist");
				if (list && list.children.length > 1) {
					list.removeChild(row);
					refreshRowIndices();
					onChange();
				}
			});
		}

		updateOutputAddrTag(row);
		return row;
	}

	function updateOutputAddrTag(row) {
		var addrInput = row.querySelector(".tx-out-addr");
		var tag = row.querySelector(".tx-addr-type-tag");
		if (!addrInput || !tag || !global.TxSigner) return;
		var val = String(addrInput.value || "").trim();
		if (!val) {
			tag.style.display = "none";
			tag.textContent = "";
			tag.className = "tx-addr-type-tag";
			return;
		}
		try {
			var info = global.TxSigner.addressToScriptPubKey(val, isTestnet());
			tag.textContent = info.type;
			tag.className = "tx-addr-type-tag valid";
			tag.style.display = "inline-block";
		} catch (e) {
			tag.textContent = "!";
			tag.className = "tx-addr-type-tag invalid";
			tag.style.display = "inline-block";
		}
	}

	// =========================================================================
	// 步骤 ①：联网准备待签名账单（观察模式 · 仅公开地址）
	// =========================================================================
	function showPrepError(elId, msg) {
		var el = document.getElementById(elId);
		if (!el) return;
		el.textContent = msg;
		el.style.display = msg ? "block" : "none";
	}

	// 严格校验并过滤外部区块链 API 返回的 UTXO 列表（防范恶意/畸形数据注入）
	function sanitizeApiUtxos(rawList) {
		if (!Array.isArray(rawList)) return [];
		var maxSats = (global.TxSigner && global.TxSigner.MAX_SATOSHIS) || 2100000000000000;
		var seen = Object.create(null);
		var clean = [];
		for (var i = 0; i < rawList.length; i++) {
			var u = rawList[i];
			if (!u || typeof u !== "object") continue;
			var txid = String(u.txid || "").trim().toLowerCase();
			if (!/^[0-9a-f]{64}$/.test(txid)) continue;
			var vout = Number(u.vout);
			if (!isFinite(vout) || Math.floor(vout) !== vout || vout < 0 || vout > 0xffffffff) continue;
			var value = Number(u.value);
			if (!isFinite(value) || Math.floor(value) !== value || value <= 0 || value > maxSats) continue;
			var key = txid + ":" + vout;
			if (seen[key]) continue;
			seen[key] = true;
			clean.push({
				txid: txid,
				vout: vout >>> 0,
				value: value,
				confirmed: !!u.confirmed
			});
		}
		return clean;
	}

	var FETCH_TIMEOUT_MS = 20000;

	function abortInFlightRequests() {
		for (var i = 0; i < activeFetchControllers.length; i++) {
			try {
				activeFetchControllers[i].abort();
			} catch (e) {}
		}
		activeFetchControllers = [];
	}

	function fetchWithTimeout(url, extraOpts, timeoutMs) {
		var opts = {
			credentials: "omit",
			referrerPolicy: "no-referrer"
		};
		if (extraOpts) {
			for (var k in extraOpts) {
				if (Object.prototype.hasOwnProperty.call(extraOpts, k)) {
					opts[k] = extraOpts[k];
				}
			}
		}

		var ms = timeoutMs || FETCH_TIMEOUT_MS;
		var controller = (typeof AbortController === "function") ? new AbortController() : null;
		if (controller) {
			opts.signal = controller.signal;
			activeFetchControllers.push(controller);
		}

		var timerId = null;
		var timedOut = false;
		var timeoutPromise = new Promise(function (_, reject) {
			if (global.setTimeout) {
				timerId = global.setTimeout(function () {
					timedOut = true;
					if (controller) {
						try { controller.abort(); } catch (e) {}
					}
					reject(new Error(t("txErrTimeout")));
				}, ms);
			}
		});

		function cleanup() {
			if (timerId !== null && global.clearTimeout) {
				global.clearTimeout(timerId);
				timerId = null;
			}
			if (controller) {
				var idx = activeFetchControllers.indexOf(controller);
				if (idx !== -1) activeFetchControllers.splice(idx, 1);
			}
		}

		var reqPromise = Promise.resolve().then(function () {
			return global.fetch(url, opts);
		});

		return Promise.race([reqPromise, timeoutPromise]).then(function (resp) {
			cleanup();
			return resp;
		}, function (err) {
			cleanup();
			if (timedOut) throw new Error(t("txErrTimeout"));
			throw err;
		});
	}

	// 严格校验并过滤外部节点推荐费率（兼容低谷期 0.1~1 sat/vB 亚 1 聪费率，同时拒绝 0/负数或 >10000 恶意超高费率）
	function sanitizeFeeRates(raw) {
		if (!raw || typeof raw !== "object") return null;
		function cleanRate(v) {
			if (typeof v !== "number" || !isFinite(v) || v < 0.1 || v > 10000) return null;
			return Math.round(v * 10) / 10;
		}
		var fast = cleanRate(raw.fastestFee);
		var half = cleanRate(raw.halfHourFee);
		var econ = cleanRate(raw.economyFee);
		if (fast === null || half === null || econ === null) return null;
		return { fastestFee: fast, halfHourFee: half, economyFee: econ };
	}

	function normalizeAddr(addr) {
		if (global.TxSigner && typeof global.TxSigner.normalizeAddress === "function") {
			return global.TxSigner.normalizeAddress(addr);
		}
		return String(addr || "").trim();
	}

	// 按所选节点适配器查询地址未花费收款记录（统一返回 [{ txid, vout, value, confirmed }]）
	function fetchUtxosByProvider(nodeKey, addr, testnet, chain) {
		var ep = resolveNodeEndpoints(nodeKey, testnet, chain);
		var base = ep.base;
		var normAddr = normalizeAddr(addr);
		// 即使被直接调用，也强制断言查询地址与目标网络严格匹配且非私钥
		if (global.TxSigner && typeof global.TxSigner.detectSpendAddressType === "function") {
			global.TxSigner.detectSpendAddressType(normAddr, !!testnet);
		}

		if (ep.kind === "blockchain") {
			var bcUrl = base + "/unspent?active=" + encodeURIComponent(normAddr) + "&limit=250&cors=true";
			return fetchWithTimeout(bcUrl).then(function (r) {
				return r.text().then(function (txt) {
					var clean = String(txt || "").trim();
					// blockchain.info 在地址无 UTXO 时可能返回 500 + "No free outputs to spend"
					if (!r.ok) {
						if (clean.toLowerCase().indexOf("no free outputs") !== -1) {
							return [];
						}
						throw new Error(clean || ("HTTP " + r.status));
					}
					var data = JSON.parse(clean);
					var outputs = (data && Array.isArray(data.unspent_outputs)) ? data.unspent_outputs : [];
					return sanitizeApiUtxos(outputs.map(function (u) {
						if (!u || typeof u !== "object") return null;
						return {
							txid: String(u.tx_hash_big_endian || "").toLowerCase(),
							vout: Number(u.tx_output_n),
							value: Number(u.value),
							confirmed: Number(u.confirmations || 0) > 0
						};
					}));
				});
			});
		}

		if (ep.kind === "blockchair") {
			var chairUrl = base + "/dashboards/address/" + encodeURIComponent(normAddr) + "?limit=0,100";
			return fetchWithTimeout(chairUrl).then(function (r) {
				return r.text().then(function (txt) {
					var parsed = null;
					try { parsed = JSON.parse(txt); } catch (e) {}
					if (!r.ok || !parsed || !parsed.data) {
						var ctxErr = (parsed && parsed.context && parsed.context.error) ? parsed.context.error : "";
						throw new Error(ctxErr || String(txt || "").trim() || ("HTTP " + r.status));
					}
					var entry = parsed.data[normAddr] || parsed.data[addr];
					if (!entry) {
						var keys = Object.keys(parsed.data);
						entry = keys.length ? parsed.data[keys[0]] : null;
					}
					var list = (entry && Array.isArray(entry.utxo)) ? entry.utxo : [];
					return sanitizeApiUtxos(list.map(function (u) {
						if (!u || typeof u !== "object") return null;
						return {
							txid: String(u.transaction_hash || u.txid || "").toLowerCase(),
							vout: Number(u.index),
							value: Number(u.value),
							confirmed: Number(u.block_id) > 0
						};
					}));
				});
			});
		}

		// 默认 Esplora 协议（mempool.space / blockstream.info / mutinynet.com）
		var esploraUrl = base + "/address/" + encodeURIComponent(normAddr) + "/utxo";
		return fetchWithTimeout(esploraUrl).then(function (r) {
			if (!r.ok) {
				return r.text().then(function (txt) { throw new Error(String(txt || "").trim() || ("HTTP " + r.status)); });
			}
			return r.json();
		}).then(function (list) {
			return sanitizeApiUtxos(Array.isArray(list) ? list.map(function (u) {
				if (!u || typeof u !== "object") return null;
				return {
					txid: String(u.txid || "").toLowerCase(),
					vout: Number(u.vout),
					value: Number(u.value),
					confirmed: !!(u.status && u.status.confirmed)
				};
			}) : []);
		});
	}

	function verifyReturnedTxid(returnedTxid, expectedTxid) {
		var clean = String(returnedTxid || "").trim().toLowerCase();
		if (!/^[0-9a-f]{64}$/.test(clean)) {
			return null;
		}
		if (expectedTxid && clean !== String(expectedTxid).toLowerCase()) {
			return false;
		}
		return clean;
	}

	// 按所选节点适配器广播已签名 Raw TX Hex（统一返回 { ok, txid?, error? }）
	function broadcastByProvider(nodeKey, rawHex, expectedTxid, testnet, chain) {
		var ep = resolveNodeEndpoints(nodeKey, testnet, chain);
		var base = ep.base;

		if (ep.kind === "blockchain") {
			var bcPushUrl = base + "/pushtx?cors=true";
			return fetchWithTimeout(bcPushUrl, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: "tx=" + encodeURIComponent(rawHex)
			}).then(function (resp) {
				return resp.text().then(function (txt) {
					var clean = String(txt || "").trim();
					if (resp.ok) {
						var verified = verifyReturnedTxid(clean, expectedTxid);
						if (verified === false) {
							return { ok: false, error: t("txErrBroadcastTxidMismatch") };
						}
						// blockchain.info 成功时返回 64 位 TXID 或 "Transaction Submitted"，拒绝任意 200 HTML（如 Wi-Fi 认证页）
						if (verified) {
							return { ok: true, txid: verified };
						}
						if (expectedTxid && /^transaction submitted\b/i.test(clean)) {
							return { ok: true, txid: expectedTxid };
						}
						return { ok: false, error: t("txErrBroadcastBadResponse") };
					}
					return { ok: false, error: clean || ("HTTP " + resp.status) };
				});
			});
		}

		if (ep.kind === "blockchair") {
			var chairPushUrl = base + "/push/transaction";
			return fetchWithTimeout(chairPushUrl, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ data: rawHex })
			}).then(function (resp) {
				return resp.text().then(function (txt) {
					var parsed = null;
					try { parsed = JSON.parse(txt); } catch (e) {}
					if (resp.ok && parsed && parsed.data && parsed.data.transaction_hash) {
						var verified = verifyReturnedTxid(parsed.data.transaction_hash, expectedTxid);
						if (verified === false) {
							return { ok: false, error: t("txErrBroadcastTxidMismatch") };
						}
						if (!verified) {
							return { ok: false, error: t("txErrBroadcastBadResponse") };
						}
						return { ok: true, txid: verified };
					}
					if (resp.ok) {
						return { ok: false, error: t("txErrBroadcastBadResponse") };
					}
					var errMsg = (parsed && parsed.context && parsed.context.error)
						? parsed.context.error
						: (String(txt || "").trim() || ("HTTP " + resp.status));
					return { ok: false, error: errMsg };
				});
			});
		}

		// 默认 Esplora 协议（mempool.space / blockstream.info / mutinynet.com）：必须严格返回匹配的 64 位 TXID
		var esploraPushUrl = base + "/tx";
		return fetchWithTimeout(esploraPushUrl, {
			method: "POST",
			headers: { "Content-Type": "text/plain" },
			body: rawHex
		}).then(function (resp) {
			return resp.text().then(function (txt) {
				var clean = String(txt || "").trim();
				if (resp.ok) {
					var verified = verifyReturnedTxid(clean, expectedTxid);
					if (verified === false) {
						return { ok: false, error: t("txErrBroadcastTxidMismatch") };
					}
					if (!verified) {
						return { ok: false, error: t("txErrBroadcastBadResponse") };
					}
					return { ok: true, txid: verified };
				}
				return { ok: false, error: clean || ("HTTP " + resp.status) };
			});
		});
	}

	function handlePrepFetch() {
		showPrepError("txpreperror", "");
		showPrepError("txprepbuilderr", "");
		var addrInput = document.getElementById("txprepaddr");
		var nodeSelect = document.getElementById("txprepnode");
		var btn = document.getElementById("txprepfetchbtn");
		var btnLabel = document.getElementById("txprepfetchlabel");
		if (!addrInput || !global.TxSigner) return;

		var reqTestnet = isTestnet();
		var activeChain = reqTestnet ? getTestChain() : "mainnet";
		var reqEpoch = networkEpoch;

		var addr = normalizeAddr(addrInput.value);
		// 防呆：如果用户在联网步骤误粘贴了 WIF 私钥，立即清空输入框并给出高危告警，绝不联网查询也不回显私钥
		if (global.TxSigner.looksLikeWif && global.TxSigner.looksLikeWif(addr)) {
			addrInput.value = "";
			showPrepError("txpreperror", t("txErrWifInPublicField"));
			return;
		}
		var spendType;
		try {
			spendType = global.TxSigner.detectSpendAddressType(addr, reqTestnet);
		} catch (err) {
			showPrepError("txpreperror", formatError(err));
			return;
		}

		var nodeKey = (nodeSelect && API_NODES[nodeSelect.value]) ? nodeSelect.value : "mempool";
		if (!reqTestnet && !MAINNET_PROVIDER_KEYS[nodeKey]) {
			nodeKey = "mempool";
		}

		if (btn) btn.disabled = true;
		if (btnLabel) btnLabel.textContent = t("txPrepFetching");

		var utxoReq = fetchUtxosByProvider(nodeKey, addr, reqTestnet, activeChain);

		// 仅在用户明确选择支持 /v1/fees/recommended 的节点时顺带查询推荐费率，不向未选中的第三方节点发请求
		var feeReq;
		if (nodeKey === "mempool" || nodeKey === "mutinynet") {
			var feeEp = resolveNodeEndpoints(nodeKey, reqTestnet, activeChain);
			feeReq = fetchWithTimeout(feeEp.base + "/v1/fees/recommended").then(function (r) {
				return r.ok ? r.json() : null;
			}).then(sanitizeFeeRates).catch(function () { return null; });
		} else {
			feeReq = Promise.resolve(null);
		}

		Promise.all([utxoReq, feeReq]).then(function (results) {
			// 若请求在途期间用户切换了主网/测试网或演练链，彻底丢弃过期响应
			if (reqEpoch !== networkEpoch) return;
			var list = results[0];
			var fees = results[1];
			prepState.address = addr;
			prepState.scriptType = spendType;
			prepState.isTestnet = reqTestnet;
			prepState.chain = activeChain;
			prepState.lastFees = fees;
			var maxIn = getMaxPrepInputs();
			var normalizedUtxos = Array.isArray(list) ? list.map(function (u) {
				return {
					txid: u.txid,
					vout: u.vout,
					value: Number(u.value),
					confirmed: !!u.confirmed,
					checked: false
				};
			}) : [];
			normalizedUtxos.sort(function (a, b) {
				if (b.value !== a.value) return b.value - a.value;
				if (a.confirmed !== b.confirmed) return a.confirmed ? -1 : 1;
				return 0;
			});
			for (var ui = 0; ui < normalizedUtxos.length; ui++) {
				normalizedUtxos[ui].checked = ui < maxIn;
			}
			prepState.utxos = normalizedUtxos;
			clearPrepBillResult();

			// 自动填充费率严格限制在 [1, 500] sat/vB 区间（向上取整且至少 1 sat/vB），避免亚 1 聪费率被标准节点拒收或异常费率诱导高额手续费
			if (fees && typeof fees.halfHourFee === "number" && isFinite(fees.halfHourFee)) {
				var feeRateEl = document.getElementById("txprepfeerate");
				if (feeRateEl) feeRateEl.value = String(Math.min(500, Math.max(1, Math.ceil(fees.halfHourFee))));
			}

			renderPrepFees();
			renderPrepUtxos();
			updatePrepSummary();
		}).catch(function (err) {
			if (reqEpoch !== networkEpoch) return;
			showPrepError("txpreperror", t("txPrepFetchErr") + (err && err.message ? err.message : String(err)));
		}).then(function () {
			if (reqEpoch !== networkEpoch) return;
			if (btn) btn.disabled = false;
			if (btnLabel) btnLabel.textContent = t("txPrepFetchBtn");
		});
	}

	function renderPrepFees() {
		var el = document.getElementById("txprepfees");
		if (!el) return;
		var f = prepState.lastFees;
		if (!f || typeof f.fastestFee !== "number") {
			el.style.display = "none";
			el.textContent = "";
			return;
		}
		el.textContent = t("txPrepFeeHint", {
			fast: f.fastestFee,
			half: f.halfHourFee,
			econ: f.economyFee
		});
		el.style.display = "block";
	}

	function getMaxPrepInputs() {
		return (global.TxSigner && global.TxSigner.MAX_BILL_INPUTS) || 200;
	}

	function getPrepCheckedCount() {
		var count = 0;
		for (var i = 0; i < prepState.utxos.length; i++) {
			if (prepState.utxos[i].checked) count++;
		}
		return count;
	}

	function syncPrepUtxoSelectionUI() {
		var total = prepState.utxos.length;
		var maxIn = getMaxPrepInputs();
		var maxSelectable = Math.min(total, maxIn);
		var checkedCount = getPrepCheckedCount();
		var atLimit = checkedCount >= maxIn;
		var allSelectableChecked = total > 0 && checkedCount >= maxSelectable;

		var metaEl = document.getElementById("txpreputxometa");
		if (metaEl) {
			if (total === 0) {
				metaEl.textContent = "";
				metaEl.className = "tx-prep-utxometa";
				metaEl.style.display = "none";
			} else {
				var hitLimit = atLimit && total > maxIn;
				metaEl.textContent = t(hitLimit ? "txPrepUtxoLimitReached" : "txPrepUtxoCount", {
					selected: checkedCount,
					total: total,
					max: maxIn
				});
				metaEl.className = "tx-prep-utxometa" + (hitLimit ? " is-limit" : "");
				metaEl.style.display = "block";
			}
		}

		var selectBtn = document.getElementById("txprepselectall");
		if (selectBtn) {
			if (total === 0) {
				selectBtn.style.display = "none";
				selectBtn.classList.remove("is-deselect");
				selectBtn.setAttribute("aria-pressed", "false");
			} else {
				selectBtn.style.display = "";
				if (allSelectableChecked) {
					selectBtn.textContent = t("txPrepDeselectAll");
					selectBtn.classList.add("is-deselect");
					selectBtn.setAttribute("aria-pressed", "true");
				} else {
					selectBtn.textContent = (total > maxIn)
						? t("txPrepSelectMax", { max: maxIn })
						: t("txPrepSelectAll");
					selectBtn.classList.remove("is-deselect");
					selectBtn.setAttribute("aria-pressed", "false");
				}
			}
		}

		var listEl = document.getElementById("txpreputxolist");
		if (!listEl) return;
		var items = listEl.querySelectorAll ? listEl.querySelectorAll(".tx-utxo-item") : [];
		for (var i = 0; i < items.length; i++) {
			var u = prepState.utxos[i];
			if (!u) continue;
			var isDisabled = atLimit && !u.checked;
			items[i].classList.toggle("is-checked", !!u.checked);
			items[i].classList.toggle("is-disabled", isDisabled);
			var chk = items[i].querySelector(".tx-utxo-check");
			if (chk) {
				chk.checked = !!u.checked;
				chk.disabled = isDisabled;
			}
		}
	}

	function renderPrepUtxos() {
		var box = document.getElementById("txpreputxobox");
		var listEl = document.getElementById("txpreputxolist");
		var builder = document.getElementById("txprepbuilder");
		var billResult = document.getElementById("txprepbillresult");
		if (!box || !listEl || !builder) return;

		if (billResult) billResult.classList.remove("visible");

		if (!prepState.utxos.length) {
			box.style.display = "block";
			listEl.innerHTML = '<div class="tx-prep-empty">' + escapeHtml(t("txPrepNoUtxos")) + "</div>";
			builder.style.display = "none";
			syncPrepUtxoSelectionUI();
			return;
		}

		box.style.display = "block";
		builder.style.display = "block";
		listEl.innerHTML = "";

		for (var i = 0; i < prepState.utxos.length; i++) {
			(function (u, idx) {
				var item = document.createElement("label");
				item.className = "tx-utxo-item" + (u.checked ? " is-checked" : "");
				var btcStr = global.TxSigner.formatSatsToBtc(u.value);
				var statusBadge = u.confirmed
					? '<span class="tx-utxo-status ok">' + escapeHtml(t("txPrepConfirmed")) + "</span>"
					: '<span class="tx-utxo-status pending">' + escapeHtml(t("txPrepUnconfirmed")) + "</span>";
				item.innerHTML =
					'<input type="checkbox" class="tx-utxo-check" data-idx="' + idx + '"' + (u.checked ? " checked" : "") + '>' +
					'<div class="tx-utxo-main">' +
						'<div class="tx-utxo-top">' +
							'<strong class="tx-utxo-amt">' + escapeHtml(btcStr) + ' BTC</strong>' +
							'<span class="tx-utxo-sats">(' + u.value.toLocaleString("en-US") + ' sat)</span>' +
							statusBadge +
						'</div>' +
						'<div class="tx-utxo-sub"><code>' + escapeHtml(shortenStr(u.txid, 14, 12)) + ' #' + u.vout + '</code></div>' +
					'</div>';

				var chk = item.querySelector(".tx-utxo-check");
				if (chk) {
					chk.addEventListener("change", function () {
						var maxIn = getMaxPrepInputs();
						if (this.checked) {
							if (!u.checked && getPrepCheckedCount() >= maxIn) {
								this.checked = false;
								syncPrepUtxoSelectionUI();
								return;
							}
							u.checked = true;
						} else {
							u.checked = false;
						}
						showPrepError("txprepbuilderr", "");
						clearPrepBillResult();
						syncPrepUtxoSelectionUI();
						updatePrepSummary();
					});
				}
				listEl.appendChild(item);
			})(prepState.utxos[i], i);
		}

		syncPrepUtxoSelectionUI();

		var outList = document.getElementById("txprepoutlist");
		if (outList && outList.children.length === 0) {
			outList.appendChild(createOutputRow({ isPrep: true }));
			refreshRowIndices();
		}
	}

	function collectPrepOutputs() {
		var outputs = [];
		var outList = document.getElementById("txprepoutlist");
		if (!outList || !outList.children) return outputs;
		for (var i = 0; i < outList.children.length; i++) {
			var ro = outList.children[i];
			var addr = ro.querySelector(".tx-out-addr") ? ro.querySelector(".tx-out-addr").value : "";
			var amtStr = ro.querySelector(".tx-out-amount") ? ro.querySelector(".tx-out-amount").value : "";
			var sats = global.TxSigner ? global.TxSigner.parseAmountToSats(amtStr, "btc") : null;
			var type = "P2WPKH";
			var dustLimit = 546;
			if (addr && global.TxSigner) {
				try {
					var dec = global.TxSigner.addressToScriptPubKey(addr, isTestnet());
					type = dec.type;
					dustLimit = dec.dustLimit;
				} catch (e) {}
			}
			outputs.push({ row: ro, address: addr, valueSats: sats, type: type, dustLimit: dustLimit });
		}
		return outputs;
	}

	function getSelectedPrepInputs() {
		var selected = [];
		for (var i = 0; i < prepState.utxos.length; i++) {
			if (prepState.utxos[i].checked) {
				selected.push({
					txid: prepState.utxos[i].txid,
					vout: prepState.utxos[i].vout,
					valueSats: prepState.utxos[i].value,
					scriptType: prepState.scriptType
				});
			}
		}
		return selected;
	}

	function fillPrepRemainingForOutput(targetRow) {
		if (!global.TxSigner) return;
		var selected = getSelectedPrepInputs();
		var outputs = collectPrepOutputs();
		var totalIn = 0;
		for (var i = 0; i < selected.length; i++) totalIn += selected[i].valueSats;
		var otherOut = 0;
		for (var j = 0; j < outputs.length; j++) {
			if (outputs[j].row !== targetRow && outputs[j].valueSats !== null) otherOut += outputs[j].valueSats;
		}
		var rateEl = document.getElementById("txprepfeerate");
		var rate = rateEl ? parseFloat(rateEl.value) : 10;
		if (!isFinite(rate) || rate < 0) rate = 0;
		// 观察模式仅掌握公开地址，P2PKH 保守按非压缩公钥上限（180 vB/in）估算，防止 1 sat/vB 时实际费率低于最低转发门槛；P2WPKH 不受影响
		var vsize = global.TxSigner.estimateVsize(selected, outputs, false);
		var rem = totalIn - otherOut - Math.ceil(vsize * rate);
		var amtInput = targetRow.querySelector(".tx-out-amount");
		if (amtInput) amtInput.value = global.TxSigner.formatSatsToBtc(rem > 0 ? rem : 0);
		clearPrepBillResult();
		updatePrepSummary();
	}

	function updatePrepSummary() {
		if (!global.TxSigner) return;
		var inEl = document.getElementById("txprepsumin");
		var outEl = document.getElementById("txprepsumout");
		var feeEl = document.getElementById("txprepsumfee");
		var sizeEl = document.getElementById("txprepsumsize");
		if (!inEl || !outEl || !feeEl || !sizeEl) return;

		var selected = getSelectedPrepInputs();
		var outputs = collectPrepOutputs();
		var totalIn = 0;
		for (var i = 0; i < selected.length; i++) totalIn += selected[i].valueSats;
		var totalOut = 0;
		var hasDust = false;
		var hasReuse = false;
		var normFrom = prepState.address ? normalizeAddr(prepState.address) : "";
		for (var j = 0; j < outputs.length; j++) {
			var o = outputs[j];
			if (o.valueSats !== null) {
				totalOut += o.valueSats;
				if (o.valueSats > 0 && o.valueSats < o.dustLimit) hasDust = true;
			}
			if (normFrom && o.address && normalizeAddr(o.address) === normFrom) {
				hasReuse = true;
			}
		}
		var fee = totalIn - totalOut;
		var vsize = global.TxSigner.estimateVsize(selected, outputs, false);
		var rate = (fee >= 0 && vsize > 0) ? (Math.round((fee / vsize) * 10) / 10) : 0;

		inEl.textContent = global.TxSigner.formatSatsToBtc(totalIn) + " BTC";
		outEl.textContent = global.TxSigner.formatSatsToBtc(totalOut) + " BTC";
		feeEl.textContent = (fee >= 0 ? "" : "-") + Math.abs(fee).toLocaleString("en-US") + " sat";
		feeEl.className = "tx-sum-val" + (fee < 0 ? " is-danger" : "");
		sizeEl.textContent = "~" + vsize + " vB · " + rate + " sat/vB";

		var prepWarnEl = document.getElementById("txprephighfeewarn");
		if (prepWarnEl) {
			var prepWarnings = [];
			if (hasReuse) {
				prepWarnings.push(t("txWarnAddressReuse"));
			}
			if (totalIn > 0 && fee < 0) {
				prepWarnings.push(t("txWarnInsufficient", { diff: Math.abs(fee).toLocaleString("en-US") }));
			}
			if (totalIn > 0 && totalOut > 0 && fee === 0) {
				prepWarnings.push(t("txWarnZeroFee"));
			}
			if (hasDust) {
				prepWarnings.push(t("txWarnDust"));
			}
			var prepFeePct = (totalOut > 0 && fee > 0) ? (fee / totalOut) * 100 : 0;
			var prepHighFee = (totalIn > 0 && totalOut > 0 && fee > 0) &&
				(prepFeePct > 5 || rate > 100 || fee > 100000);
			if (prepHighFee) {
				prepWarnings.push(t("txPrepWarnHighFee", {
					fee: fee.toLocaleString("en-US"),
					pct: Math.round(prepFeePct * 10) / 10,
					rate: rate
				}));
			}
			if (prepWarnings.length > 0) {
				prepWarnEl.textContent = prepWarnings.join(" ");
				prepWarnEl.style.display = "block";
			} else {
				prepWarnEl.textContent = "";
				prepWarnEl.style.display = "none";
			}
		}
	}

	function handlePrepBuildBill() {
		showPrepError("txprepbuilderr", "");
		if (!global.TxSigner) return;
		var curTestnet = isTestnet();
		var curChain = curTestnet ? getTestChain() : "mainnet";
		if (prepState.isTestnet !== curTestnet) {
			showPrepError("txprepbuilderr", t("txErrBillNetwork"));
			return;
		}
		if (prepState.chain !== curChain) {
			showPrepError("txprepbuilderr", t("txErrBillChainMismatch", { detail: prepState.chain }));
			return;
		}
		var selected = getSelectedPrepInputs();
		var outputs = collectPrepOutputs();
		var rbfEl = document.getElementById("txpreprbf");

		try {
			var bill = global.TxSigner.createUnsignedBill({
				isTestnet: curTestnet,
				chain: curChain,
				fromAddress: prepState.address,
				rbf: rbfEl ? !!rbfEl.checked : true,
				inputs: selected,
				outputs: outputs.map(function (o) {
					return { address: o.address, valueSats: o.valueSats };
				})
			});
			prepState.lastBillJson = bill.json;
			renderPrepBillResult(bill.json);
		} catch (err) {
			showPrepError("txprepbuilderr", formatError(err));
		}
	}

	function clearPrepBillResult() {
		prepState.lastBillJson = "";
		var area = document.getElementById("txprepbillresult");
		if (area) area.classList.remove("visible");
		var jsonEl = document.getElementById("txprepbilljson");
		if (jsonEl) jsonEl.textContent = "";
		var qrBox = document.getElementById("txprepbillqr");
		if (qrBox) qrBox.innerHTML = "";
		var qrMeta = document.getElementById("txprepbillqrmeta");
		if (qrMeta) qrMeta.textContent = "";
	}

	function renderPrepBillResult(jsonStr) {
		var area = document.getElementById("txprepbillresult");
		var jsonEl = document.getElementById("txprepbilljson");
		var qrBox = document.getElementById("txprepbillqr");
		var qrMeta = document.getElementById("txprepbillqrmeta");
		if (!area || !jsonEl) return;

		jsonEl.textContent = jsonStr;
		if (qrBox && global.QRCodeHelper && typeof global.QRCodeHelper.createDataCanvas === "function") {
			qrBox.innerHTML = "";
			var qrInfo = global.QRCodeHelper.createDataCanvas(jsonStr, { maxSize: 250 });
			if (qrInfo && qrInfo.canvas) {
				qrBox.appendChild(qrInfo.canvas);
				if (qrMeta) {
					qrMeta.textContent = t("txSignedQrMeta", {
						version: qrInfo.typeNumber,
						level: qrInfo.errorCorrectLevelName,
						chars: jsonStr.length
					});
					qrMeta.className = "tx-qr-meta";
				}
			} else if (qrMeta) {
				qrMeta.textContent = t("txSignedQrTooLarge", { chars: jsonStr.length });
				qrMeta.className = "tx-qr-meta warn";
			}
		}
		area.classList.add("visible");
		resetCopyButtons();
	}

	// =========================================================================
	// 步骤 ②：离线确认与签名（支持导入账单 / 折叠手动填写 / 确认单 / 高矿工费硬拦截）
	// =========================================================================
	function loadFromBrainWallet(silent) {
		var wifInput = document.getElementById("txwif");
		if (!wifInput) return false;
		var wallet = (global.BrainWallet && typeof global.BrainWallet.getLastWallet === "function")
			? global.BrainWallet.getLastWallet()
			: null;
		if (!wallet || !wallet.privateKeyWif) {
			if (!silent) showSignError(t("txNoBrainWalletYet"));
			return false;
		}
		wifInput.value = wallet.privateKeyWif;
		loadedFromBrainNotice = true;
		clearSignError();
		onWifChanged();
		return true;
	}

	function onWifChanged() {
		var wifInput = document.getElementById("txwif");
		var infoBox = document.getElementById("txderivedinfo");
		if (!wifInput || !infoBox || !global.TxSigner) return;

		var raw = String(wifInput.value || "").trim();
		if (!raw) {
			currentKeyInfo = null;
			loadedFromBrainNotice = false;
			infoBox.innerHTML = "";
			infoBox.className = "tx-derived-info";
			infoBox.style.display = "none";
			syncInputScriptTypes(false);
			updateSummary();
			return;
		}

		try {
			// 仅缓存派生公开信息（不将原始私钥字节或 BigInteger 滞留在 UI 闭包内存中）
			currentKeyInfo = (typeof global.TxSigner.inspectWif === "function")
				? global.TxSigner.inspectWif(raw, isTestnet())
				: global.TxSigner.parseWif(raw, isTestnet());
			infoBox.className = "tx-derived-info valid";
			infoBox.style.display = "block";
			var html = "";
			if (loadedFromBrainNotice) {
				html += '<div class="tx-derived-badge">' + escapeHtml(t("txLoadedFromBrain")) + "</div>";
			}
			if (currentKeyInfo.compressed && currentKeyInfo.p2wpkhAddress) {
				html += '<div class="tx-derived-line"><span class="tx-derived-k">' + escapeHtml(t("txDerivedP2wpkh")) + '</span><code class="tx-derived-v">' + escapeHtml(currentKeyInfo.p2wpkhAddress) + "</code></div>";
			}
			html += '<div class="tx-derived-line"><span class="tx-derived-k">' + escapeHtml(t("txDerivedP2pkh")) + '</span><code class="tx-derived-v">' + escapeHtml(currentKeyInfo.p2pkhAddress) + "</code></div>";
			if (!currentKeyInfo.compressed) {
				html += '<div class="tx-derived-warn">' + escapeHtml(t("txDerivedUncompressedWarn")) + "</div>";
			}
			infoBox.innerHTML = html;
		} catch (err) {
			currentKeyInfo = null;
			loadedFromBrainNotice = false;
			infoBox.className = "tx-derived-info invalid";
			infoBox.style.display = "block";
			infoBox.textContent = formatError(err);
		}

		syncInputScriptTypes(false);
		updateSummary();
	}

	function syncInputScriptTypes(forceDefault) {
		var list = document.getElementById("txinputslist");
		if (!list || !list.querySelectorAll) return;
		var selects = list.querySelectorAll(".tx-in-type");
		var forceLegacy = !!(currentKeyInfo && !currentKeyInfo.compressed);
		var targetType = forceLegacy ? "p2pkh" : "p2wpkh";

		for (var i = 0; i < selects.length; i++) {
			var sel = selects[i];
			var segOpt = sel.querySelector ? sel.querySelector('option[value="p2wpkh"]') : null;
			if (segOpt) segOpt.disabled = forceLegacy;
			if (forceLegacy || forceDefault) {
				sel.value = targetType;
			}
		}
		if (forceDefault) updateSummary();
	}

	function createInputRow(defaults) {
		defaults = defaults || {};
		var row = document.createElement("div");
		row.className = "tx-item-card tx-input-row";
		var defaultType = defaults.scriptType || ((currentKeyInfo && !currentKeyInfo.compressed) ? "p2pkh" : "p2wpkh");
		var unitTag = (currentUnit === "sat") ? "sat" : "BTC";

		row.innerHTML =
			'<div class="tx-item-top">' +
				'<span class="tx-item-index"></span>' +
				'<button type="button" class="btn btn-ghost-danger tx-remove-btn">' + escapeHtml(t("txRemoveRow")) + '</button>' +
			'</div>' +
			'<div class="tx-grid-in">' +
				'<div class="tx-field tx-span-txid">' +
					'<label class="tx-sublabel" data-tx-i18n="txInputTxid">' + escapeHtml(t("txInputTxid")) + '</label>' +
					'<input type="text" class="text-input tx-mono-input tx-in-txid" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="' + escapeHtml(t("txInputTxidPlaceholder")) + '" value="' + escapeHtml(defaults.txid || "") + '">' +
				'</div>' +
				'<div class="tx-field tx-span-vout">' +
					'<label class="tx-sublabel" data-tx-i18n="txInputVout">' + escapeHtml(t("txInputVout")) + '</label>' +
					'<input type="number" min="0" step="1" class="text-input tx-mono-input tx-in-vout" title="' + escapeHtml(t("txInputVoutHint")) + '" value="' + escapeHtml(defaults.vout !== undefined ? String(defaults.vout) : "0") + '">' +
				'</div>' +
				'<div class="tx-field tx-span-amt">' +
					'<label class="tx-sublabel"><span data-tx-i18n="txInputAmount">' + escapeHtml(t("txInputAmount")) + '</span> (<span class="tx-unit-tag">' + unitTag + '</span>)</label>' +
					'<input type="text" inputmode="decimal" class="text-input tx-mono-input tx-in-amount" autocomplete="off" placeholder="' + (currentUnit === "sat" ? "100000" : "0.001") + '" value="' + escapeHtml(defaults.amount || "") + '">' +
				'</div>' +
				'<div class="tx-field tx-span-type">' +
					'<label class="tx-sublabel" data-tx-i18n="txInputType">' + escapeHtml(t("txInputType")) + '</label>' +
					'<select class="text-input tx-select tx-in-type">' +
						'<option value="p2wpkh"' + (defaultType === "p2wpkh" ? " selected" : "") + '>' + escapeHtml(t("txTypeP2wpkh")) + '</option>' +
						'<option value="p2pkh"' + (defaultType === "p2pkh" ? " selected" : "") + '>' + escapeHtml(t("txTypeP2pkh")) + '</option>' +
					'</select>' +
				'</div>' +
			'</div>';

		var inputs = row.querySelectorAll("input, select");
		for (var i = 0; i < inputs.length; i++) {
			inputs[i].addEventListener("input", function () {
				importedFromAddress = "";
				importedBillMissingFrom = false;
				updateSummary();
			});
			inputs[i].addEventListener("change", function () {
				importedFromAddress = "";
				importedBillMissingFrom = false;
				updateSummary();
			});
		}
		var rmBtn = row.querySelector(".tx-remove-btn");
		if (rmBtn) {
			rmBtn.addEventListener("click", function () {
				var list = document.getElementById("txinputslist");
				if (list && list.children.length > 1) {
					list.removeChild(row);
					importedFromAddress = "";
					importedBillMissingFrom = false;
					refreshRowIndices();
					updateSummary();
				}
			});
		}
		return row;
	}

	function refreshRowIndices() {
		var listIds = ["txinputslist", "txoutputslist", "txprepoutlist"];
		for (var l = 0; l < listIds.length; l++) {
			var list = document.getElementById(listIds[l]);
			if (!list || !list.children) continue;
			var count = list.children.length;
			for (var i = 0; i < count; i++) {
				var r = list.children[i];
				var idxEl = r.querySelector(".tx-item-index");
				if (idxEl) idxEl.textContent = "#" + (i + 1);
				var rm = r.querySelector(".tx-remove-btn");
				if (rm) rm.style.display = (count > 1) ? "inline-flex" : "none";
			}
		}
	}

	function collectUiRows() {
		var inputs = [];
		var inList = document.getElementById("txinputslist");
		if (inList && inList.children) {
			for (var i = 0; i < inList.children.length; i++) {
				var r = inList.children[i];
				var txid = r.querySelector(".tx-in-txid") ? r.querySelector(".tx-in-txid").value : "";
				var vout = r.querySelector(".tx-in-vout") ? r.querySelector(".tx-in-vout").value : "0";
				var amtStr = r.querySelector(".tx-in-amount") ? r.querySelector(".tx-in-amount").value : "";
				var st = r.querySelector(".tx-in-type") ? r.querySelector(".tx-in-type").value : "p2wpkh";
				var sats = global.TxSigner ? global.TxSigner.parseAmountToSats(amtStr, currentUnit) : null;
				inputs.push({ row: r, txid: txid, vout: vout, valueSats: sats, scriptType: st });
			}
		}

		var outputs = [];
		var outList = document.getElementById("txoutputslist");
		if (outList && outList.children) {
			for (var j = 0; j < outList.children.length; j++) {
				var ro = outList.children[j];
				var addr = ro.querySelector(".tx-out-addr") ? ro.querySelector(".tx-out-addr").value : "";
				var oAmtStr = ro.querySelector(".tx-out-amount") ? ro.querySelector(".tx-out-amount").value : "";
				var oSats = global.TxSigner ? global.TxSigner.parseAmountToSats(oAmtStr, currentUnit) : null;
				var addrType = "P2WPKH";
				var dustLimit = 546;
				var addrValid = false;
				if (addr && global.TxSigner) {
					try {
						var decoded = global.TxSigner.addressToScriptPubKey(addr, isTestnet());
						addrType = decoded.type;
						dustLimit = decoded.dustLimit;
						addrValid = true;
					} catch (e) {}
				}
				outputs.push({ row: ro, address: addr.trim(), valueSats: oSats, type: addrType, dustLimit: dustLimit, addrValid: addrValid });
			}
		}
		return { inputs: inputs, outputs: outputs };
	}

	function fillRemainingForOutput(targetRow) {
		if (!global.TxSigner) return;
		var rows = collectUiRows();
		var totalIn = 0;
		for (var i = 0; i < rows.inputs.length; i++) {
			if (rows.inputs[i].valueSats !== null) totalIn += rows.inputs[i].valueSats;
		}
		var otherOut = 0;
		for (var j = 0; j < rows.outputs.length; j++) {
			if (rows.outputs[j].row !== targetRow && rows.outputs[j].valueSats !== null) {
				otherOut += rows.outputs[j].valueSats;
			}
		}
		var feeRateEl = document.getElementById("txtargetfeerate");
		var feeRate = feeRateEl ? parseFloat(feeRateEl.value) : 10;
		if (!isFinite(feeRate) || feeRate < 0) feeRate = 0;

		var estVsize = global.TxSigner.estimateVsize(
			rows.inputs,
			rows.outputs,
			currentKeyInfo ? currentKeyInfo.compressed : false
		);
		var estFee = Math.ceil(estVsize * feeRate);
		var remaining = totalIn - otherOut - estFee;
		var amtInput = targetRow.querySelector(".tx-out-amount");
		if (amtInput) {
			amtInput.value = formatSatsForInput(remaining > 0 ? remaining : 0);
		}
		updateSummary();
	}

	function setUnit(newUnit) {
		if (newUnit !== "btc" && newUnit !== "sat") return;
		if (newUnit === currentUnit) return;
		var oldUnit = currentUnit;

		var amountInputs = document.querySelectorAll ? document.querySelectorAll("#txpanelsign .tx-in-amount, #txpanelsign .tx-out-amount") : [];
		currentUnit = newUnit;
		for (var i = 0; i < amountInputs.length; i++) {
			var inp = amountInputs[i];
			var sats = global.TxSigner ? global.TxSigner.parseAmountToSats(inp.value, oldUnit) : null;
			if (sats !== null) inp.value = formatSatsForInput(sats);
			inp.setAttribute("placeholder", newUnit === "sat" ? "100000" : "0.001");
		}

		var unitTags = document.querySelectorAll ? document.querySelectorAll("#txpanelsign .tx-unit-tag") : [];
		for (var j = 0; j < unitTags.length; j++) {
			unitTags[j].textContent = (newUnit === "sat") ? "sat" : "BTC";
		}

		var btcBtn = document.getElementById("txunitbtc");
		var satBtn = document.getElementById("txunitsat");
		if (btcBtn) {
			btcBtn.classList.toggle("active", newUnit === "btc");
			btcBtn.setAttribute("aria-pressed", newUnit === "btc" ? "true" : "false");
		}
		if (satBtn) {
			satBtn.classList.toggle("active", newUnit === "sat");
			satBtn.setAttribute("aria-pressed", newUnit === "sat" ? "true" : "false");
		}
		updateSummary();
	}

	// 导入待签名账单 JSON -> 填充表单 + 展示人性化转账确认单
	function importBillJson(jsonStr) {
		var statusEl = document.getElementById("tximportstatus");
		var inputEl = document.getElementById("tximportbillinput");
		if (inputEl && jsonStr !== undefined) {
			inputEl.value = jsonStr;
		}
		var text = inputEl ? String(inputEl.value || "").trim() : String(jsonStr || "").trim();
		if (!global.TxSigner) return false;

		try {
			var curTestnet = isTestnet();
			var curChain = curTestnet ? getTestChain() : "mainnet";
			var bill = global.TxSigner.parseUnsignedBill(text, curTestnet, curChain);
			importedFromAddress = bill.fromAddress || "";
			importedBillMissingFrom = !importedFromAddress;

			var inList = document.getElementById("txinputslist");
			if (inList) {
				inList.innerHTML = "";
				for (var i = 0; i < bill.inputs.length; i++) {
					var bi = bill.inputs[i];
					inList.appendChild(createInputRow({
						txid: bi.txid,
						vout: bi.vout,
						amount: formatSatsForInput(bi.valueSats),
						scriptType: bi.scriptType
					}));
				}
			}

			var outList = document.getElementById("txoutputslist");
			if (outList) {
				outList.innerHTML = "";
				for (var j = 0; j < bill.outputs.length; j++) {
					var bo = bill.outputs[j];
					outList.appendChild(createOutputRow({
						isPrep: false,
						address: bo.address,
						amount: formatSatsForInput(bo.valueSats)
					}));
				}
			}

			var rbfEl = document.getElementById("txrbf");
			if (rbfEl) rbfEl.checked = !!bill.rbf;

			refreshRowIndices();
			syncInputScriptTypes(false);
			setManualDrawerOpen(false);
			clearSignError();
			hideSignedResult();
			updateSummary();

			if (statusEl) {
				statusEl.textContent = t("txImportSuccess");
				statusEl.className = "tx-import-status ok";
				statusEl.style.display = "block";
			}
			return true;
		} catch (err) {
			if (statusEl) {
				statusEl.textContent = formatError(err);
				statusEl.className = "tx-import-status err";
				statusEl.style.display = "block";
			}
			return false;
		}
	}

	function clearImportedBill() {
		importedFromAddress = "";
		importedBillMissingFrom = false;
		var inputEl = document.getElementById("tximportbillinput");
		if (inputEl) inputEl.value = "";
		var statusEl = document.getElementById("tximportstatus");
		if (statusEl) {
			statusEl.textContent = "";
			statusEl.style.display = "none";
		}
		var inList = document.getElementById("txinputslist");
		if (inList) {
			inList.innerHTML = "";
			inList.appendChild(createInputRow());
		}
		var outList = document.getElementById("txoutputslist");
		if (outList) {
			outList.innerHTML = "";
			outList.appendChild(createOutputRow({ isPrep: false }));
		}
		refreshRowIndices();
		updateSummary();
	}

	// 渲染银行转账风格确认卡片
	function renderConfirmCard(rows, totalIn, totalOut, fee, estVsize, estRate) {
		var card = document.getElementById("txconfirmcard");
		if (!card || !global.TxSigner) return;

		var validInputs = rows.inputs.filter(function (x) { return x.valueSats !== null && x.valueSats > 0; });
		var validOutputs = rows.outputs.filter(function (x) { return x.address && x.valueSats !== null && x.valueSats > 0; });

		if (validInputs.length === 0 && validOutputs.length === 0) {
			card.style.display = "none";
			card.innerHTML = "";
			return;
		}

		var testNow = isTestnet();
		var netBadgeText = testNow ? t("txConfirmNetTest", { net: getActiveNetworkDisplay() }) : t("txConfirmNetMain");
		var html =
			'<div class="tx-confirm-header-row">' +
				'<div class="tx-confirm-title">' + escapeHtml(t("txConfirmCardTitle")) + "</div>" +
				'<span class="tx-net-pill ' + (testNow ? "is-test" : "is-main") + '">' + escapeHtml(netBadgeText) + "</span>" +
			"</div>";

		if (importedFromAddress && currentKeyInfo) {
			var normFrom = normalizeAddr(importedFromAddress);
			var matched = (normFrom === normalizeAddr(currentKeyInfo.p2wpkhAddress) || normFrom === normalizeAddr(currentKeyInfo.p2pkhAddress));
			html += '<div class="tx-confirm-match ' + (matched ? "ok" : "warn") + '">' +
				escapeHtml(matched ? t("txConfirmAddrMatch") : t("txConfirmAddrMismatch", { billAddr: importedFromAddress })) +
			"</div>";
		} else if (importedBillMissingFrom) {
			html += '<div class="tx-confirm-match warn">' + escapeHtml(t("txConfirmNoFromWarn")) + "</div>";
		}

		html += '<div class="tx-confirm-rows">';
		html += '<div class="tx-confirm-row">' +
			'<span class="tx-confirm-k">' + escapeHtml(t("txConfirmSpend")) + '</span>' +
			'<div class="tx-confirm-v">' +
				'<strong>' + escapeHtml(global.TxSigner.formatSatsToBtc(totalIn)) + ' BTC</strong>' +
				'<span class="tx-confirm-sub">(' + escapeHtml(t("txConfirmSpendSub", { count: validInputs.length })) + ')</span>' +
			'</div>' +
		'</div>';

		html += '<div class="tx-confirm-row tx-confirm-row-outs">' +
			'<span class="tx-confirm-k">' + escapeHtml(t("txConfirmOutputs")) + '</span>' +
			'<div class="tx-confirm-out-list">';
		for (var i = 0; i < validOutputs.length; i++) {
			var o = validOutputs[i];
			html += '<div class="tx-confirm-out-item">' +
				'<code class="tx-confirm-addr">' + escapeHtml(o.address) + '</code>' +
				'<strong class="tx-confirm-out-amt">' + escapeHtml(global.TxSigner.formatSatsToBtc(o.valueSats)) + ' BTC</strong>' +
			'</div>';
		}
		html += '</div></div>';

		html += '<div class="tx-confirm-row">' +
			'<span class="tx-confirm-k">' + escapeHtml(t("txConfirmFee")) + '</span>' +
			'<div class="tx-confirm-v">' +
				'<strong class="' + (fee < 0 ? "is-danger" : "") + '">' + (fee >= 0 ? "" : "-") + Math.abs(fee).toLocaleString("en-US") + ' sat</strong>' +
				'<span class="tx-confirm-sub">(' + escapeHtml(global.TxSigner.formatSatsToBtc(Math.max(0, fee))) + ' BTC · ~' + estRate + ' sat/vB)</span>' +
			'</div>' +
		'</div>';
		html += "</div>";

		card.innerHTML = html;
		card.style.display = "block";
	}

	function syncSignButtonLock() {
		var signBtn = document.getElementById("txsignbtn");
		var ackBox = document.getElementById("txhighfeeack");
		if (!signBtn) return;
		if (highFeeBlocked && (!ackBox || !ackBox.checked)) {
			signBtn.disabled = true;
		} else {
			signBtn.disabled = false;
		}
	}

	// 实时汇总 + 地址复用提醒 + 粉尘提醒 + 高矿工费红色防呆拦截条
	function updateSummary() {
		if (!global.TxSigner) return;
		var inEl = document.getElementById("txsuminput");
		var outEl = document.getElementById("txsumoutput");
		var feeEl = document.getElementById("txsumfee");
		var sizeEl = document.getElementById("txsumsize");
		var warnEl = document.getElementById("txsafetywarn");
		var reuseEl = document.getElementById("txreusewarn");
		var gateEl = document.getElementById("txhighfeegate");
		var gateMsg = document.getElementById("txhighfeemsg");
		var ackBox = document.getElementById("txhighfeeack");
		if (!inEl || !outEl || !feeEl || !sizeEl) return;

		var rows = collectUiRows();
		var totalIn = 0;
		for (var i = 0; i < rows.inputs.length; i++) {
			if (rows.inputs[i].valueSats !== null) totalIn += rows.inputs[i].valueSats;
		}
		var totalOut = 0;
		var hasDust = false;
		var hasReuse = false;
		for (var j = 0; j < rows.outputs.length; j++) {
			var o = rows.outputs[j];
			if (o.valueSats !== null) {
				totalOut += o.valueSats;
				if (o.valueSats > 0 && o.valueSats < o.dustLimit) hasDust = true;
			}
			if (currentKeyInfo && o.address) {
				var normOutAddr = normalizeAddr(o.address);
				if (normOutAddr === normalizeAddr(currentKeyInfo.p2wpkhAddress) || normOutAddr === normalizeAddr(currentKeyInfo.p2pkhAddress)) {
					hasReuse = true;
				}
			}
		}

		var fee = totalIn - totalOut;
		var estVsize = global.TxSigner.estimateVsize(
			rows.inputs,
			rows.outputs,
			currentKeyInfo ? currentKeyInfo.compressed : false
		);
		var estRate = (fee >= 0 && estVsize > 0) ? (Math.round((fee / estVsize) * 10) / 10) : 0;

		inEl.textContent = formatSatsDisplay(totalIn);
		outEl.textContent = formatSatsDisplay(totalOut);
		feeEl.textContent = (fee >= 0)
			? (fee.toLocaleString("en-US") + " sat")
			: ("-" + Math.abs(fee).toLocaleString("en-US") + " sat");
		feeEl.className = "tx-sum-val" + (fee < 0 ? " is-danger" : "");
		sizeEl.textContent = "~" + estVsize + " vB · " + estRate + " sat/vB";

		renderConfirmCard(rows, totalIn, totalOut, fee, estVsize, estRate);

		if (reuseEl) {
			if (hasReuse) {
				reuseEl.textContent = t("txWarnAddressReuse");
				reuseEl.style.display = "block";
			} else {
				reuseEl.textContent = "";
				reuseEl.style.display = "none";
			}
		}

		if (warnEl) {
			var warnings = [];
			if (totalIn > 0 && fee < 0) {
				warnings.push(t("txWarnInsufficient", { diff: Math.abs(fee).toLocaleString("en-US") }));
			}
			if (totalIn > 0 && totalOut > 0 && fee === 0) {
				warnings.push(t("txWarnZeroFee"));
			}
			if (hasDust) {
				warnings.push(t("txWarnDust"));
			}
			if (warnings.length > 0) {
				warnEl.textContent = warnings.join(" ");
				warnEl.style.display = "block";
			} else {
				warnEl.textContent = "";
				warnEl.style.display = "none";
			}
		}

		// 防呆拦截条件：矿工费 > 转出总额 5% 或 费率 > 100 sat/vB（或 > 100,000 sat）
		var feePctOfOut = (totalOut > 0 && fee > 0) ? (fee / totalOut) * 100 : 0;
		var isHighFee = (totalIn > 0 && totalOut > 0 && fee > 0) &&
			(feePctOfOut > 5 || estRate > 100 || fee > 100000);

		var sigKey = totalIn + ":" + totalOut + ":" + fee + ":" + rows.inputs.length + ":" + rows.outputs.length + ":" + estVsize;
		if (isHighFee) {
			if (sigKey !== lastHighFeeSig && ackBox) {
				ackBox.checked = false;
			}
			lastHighFeeSig = sigKey;
			highFeeBlocked = true;
			if (gateEl && gateMsg) {
				gateMsg.textContent = t("txWarnHighFee", {
					fee: fee.toLocaleString("en-US"),
					pct: Math.round(feePctOfOut * 10) / 10,
					rate: estRate
				});
				gateEl.style.display = "block";
			}
		} else {
			highFeeBlocked = false;
			lastHighFeeSig = "";
			if (ackBox) ackBox.checked = false;
			if (gateEl) gateEl.style.display = "none";
		}

		syncSignButtonLock();
	}

	function showSignError(msg) {
		var errEl = document.getElementById("txerror");
		if (!errEl) return;
		errEl.textContent = msg;
		errEl.style.display = "block";
	}

	function clearSignError() {
		var errEl = document.getElementById("txerror");
		if (!errEl) return;
		errEl.textContent = "";
		errEl.style.display = "none";
	}

	function handleSign() {
		clearSignError();
		if (!global.TxSigner) return;
		var ackBox = document.getElementById("txhighfeeack");
		if (highFeeBlocked && (!ackBox || !ackBox.checked)) {
			return;
		}

		var wifInput = document.getElementById("txwif");
		var rbfCheckbox = document.getElementById("txrbf");
		var rows = collectUiRows();
		var curTestnet = isTestnet();
		var curChain = curTestnet ? getTestChain() : "mainnet";

		// 若来自导入账单且声明了来源地址，强制核对当前私钥与账单来源地址一致，避免用错私钥签出无效交易
		if (importedFromAddress && currentKeyInfo) {
			var normBillFrom = normalizeAddr(importedFromAddress);
			var keyMatchesBill = (normBillFrom === normalizeAddr(currentKeyInfo.p2wpkhAddress) || normBillFrom === normalizeAddr(currentKeyInfo.p2pkhAddress));
			if (!keyMatchesBill) {
				showSignError(t("txErrBillKeyMismatch", { billAddr: importedFromAddress }));
				return;
			}
		}

		try {
			var res = global.TxSigner.signTransaction({
				wif: wifInput ? wifInput.value : "",
				isTestnet: curTestnet,
				inputs: rows.inputs.map(function (item) {
					return {
						txid: item.txid,
						vout: item.vout,
						valueSats: item.valueSats,
						scriptType: item.scriptType
					};
				}),
				outputs: rows.outputs.map(function (item) {
					return {
						address: item.address,
						valueSats: item.valueSats
					};
				}),
				rbf: rbfCheckbox ? !!rbfCheckbox.checked : true
			});

			res.isTestnet = curTestnet;
			res.chain = curChain;
			lastSignedResult = res;
			signedTxNetworks[res.rawHex.toLowerCase()] = { isTestnet: curTestnet, chain: curChain };
			renderSignedResult(res);
		} catch (err) {
			lastSignedResult = null;
			hideSignedResult();
			showSignError(formatError(err, "txErrSignFailed"));
		}
	}

	function renderSignedResult(res) {
		var area = document.getElementById("txresultarea");
		var txidEl = document.getElementById("txsignedtxid");
		var hexEl = document.getElementById("txsignedhex");
		var jsonEl = document.getElementById("txsignedjson");
		var metaEl = document.getElementById("txsignedmeta");
		var qrBox = document.getElementById("txsignedqr");
		var qrMetaEl = document.getElementById("txsignedqrmeta");
		if (!area || !txidEl || !hexEl) return;

		txidEl.textContent = res.txid;
		hexEl.textContent = res.rawHex;
		if (jsonEl) {
			if (global.TxSigner && typeof global.TxSigner.decodeRawTxToHumanJson === "function") {
				try {
					var decoded = global.TxSigner.decodeRawTxToHumanJson(res.rawHex, !!res.isTestnet);
					jsonEl.textContent = JSON.stringify(decoded, null, 2);
				} catch (err) {
					jsonEl.textContent = "";
				}
			} else {
				jsonEl.textContent = "";
			}
		}

		if (metaEl) {
			var kind = res.isSegWit ? t("txMetaSegwit") : t("txMetaLegacy");
			var resNetLabel = res.isTestnet ? ("TESTNET · " + (res.chain || getTestChain())) : t("netMainnet");
			metaEl.textContent =
				"[" + resNetLabel + "] · " +
				kind + " · " +
				t("txMetaBytes", { size: res.size, vsize: res.vsize }) + " · " +
				t("txMetaFee", { fee: res.feeSats.toLocaleString("en-US"), rate: res.feeRate });
		}

		if (qrBox && global.QRCodeHelper && typeof global.QRCodeHelper.createDataCanvas === "function") {
			qrBox.innerHTML = "";
			var qrInfo = global.QRCodeHelper.createDataCanvas(res.rawHex, { maxSize: 270 });
			if (qrInfo && qrInfo.canvas) {
				qrBox.appendChild(qrInfo.canvas);
				if (qrMetaEl) {
					qrMetaEl.textContent = t("txSignedQrMeta", {
						version: qrInfo.typeNumber,
						level: qrInfo.errorCorrectLevelName,
						chars: res.rawHex.length
					});
					qrMetaEl.className = "tx-qr-meta";
				}
			} else if (qrMetaEl) {
				qrMetaEl.textContent = t("txSignedQrTooLarge", { chars: res.rawHex.length });
				qrMetaEl.className = "tx-qr-meta warn";
			}
		}

		area.classList.add("visible");
		resetCopyButtons();
	}

	function hideSignedResult() {
		var area = document.getElementById("txresultarea");
		if (area) area.classList.remove("visible");
		var ids = ["txsignedtxid", "txsignedhex", "txsignedjson", "txsignedmeta", "txsignedqrmeta"];
		for (var i = 0; i < ids.length; i++) {
			var el = document.getElementById(ids[i]);
			if (el) el.textContent = "";
		}
		var qrBox = document.getElementById("txsignedqr");
		if (qrBox) qrBox.innerHTML = "";
	}

	function clearSignForm() {
		clearSignError();
		lastSignedResult = null;
		loadedFromBrainNotice = false;
		currentKeyInfo = null;
		importedFromAddress = "";
		importedBillMissingFrom = false;
		highFeeBlocked = false;
		lastHighFeeSig = "";
		hideSignedResult();

		var wifInput = document.getElementById("txwif");
		if (wifInput) wifInput.value = "";
		var showWif = document.getElementById("txwifshow");
		if (showWif) {
			showWif.checked = false;
			if (wifInput) wifInput.setAttribute("type", "password");
		}
		var infoBox = document.getElementById("txderivedinfo");
		if (infoBox) {
			infoBox.innerHTML = "";
			infoBox.style.display = "none";
		}
		var impIn = document.getElementById("tximportbillinput");
		if (impIn) impIn.value = "";
		var impSt = document.getElementById("tximportstatus");
		if (impSt) {
			impSt.textContent = "";
			impSt.style.display = "none";
		}
		var ackBox = document.getElementById("txhighfeeack");
		if (ackBox) ackBox.checked = false;

		var inList = document.getElementById("txinputslist");
		if (inList) {
			inList.innerHTML = "";
			inList.appendChild(createInputRow());
		}
		var outList = document.getElementById("txoutputslist");
		if (outList) {
			outList.innerHTML = "";
			outList.appendChild(createOutputRow({ isPrep: false }));
		}
		refreshRowIndices();
		updateSummary();
	}

	// =========================================================================
	// 步骤 ③：链上广播（仅联网设备 · 离线预解析 + 主动广播）
	// =========================================================================
	function updateEnvNotices() {
		var offline = (global.location && global.location.protocol === "file:") ||
			(global.navigator && global.navigator.onLine === false);

		var prepEnv = document.getElementById("txprepenv");
		var netLabel = getActiveNetworkDisplay();
		if (prepEnv) {
			prepEnv.textContent = "[" + netLabel + "] " + (offline ? t("txPrepEnvOffline") : t("txPrepEnvOnline"));
			prepEnv.className = "tx-broadcast-env " + (offline ? "is-offline" : "is-online");
		}

		var broadEnv = document.getElementById("txbroadcastenv");
		if (broadEnv) {
			broadEnv.textContent = "[" + netLabel + "] " + (offline ? t("txBroadcastEnvOffline") : t("txBroadcastEnvOnline"));
			broadEnv.className = "tx-broadcast-env " + (offline ? "is-offline" : "is-online");
		}

		syncProviderControls();

		// 动态同步广播按钮文案，明确标示主网 BTC 或当前测试链，杜绝视觉混淆
		var brBtn = document.getElementById("txbroadcastbtn");
		var brLbl = document.getElementById("txbroadcastbtnlabel");
		if (brLbl && (!brBtn || !brBtn.disabled)) {
			brLbl.textContent = isTestnet()
				? t("txBroadcastBtnTest", { net: getActiveNetworkDisplay() })
				: t("txBroadcastBtnMain");
		}

		var mempoolLink = document.getElementById("txlinkmempool");
		var blockstreamLink = document.getElementById("txlinkblockstream");
		var blockchainLink = document.getElementById("txlinkblockchain");
		var blockchairLink = document.getElementById("txlinkblockchair");
		var test = isTestnet();
		var chain = test ? getTestChain() : "mainnet";
		var mempoolEp = resolveNodeEndpoints(chain === "mutinynet" ? "mutinynet" : "mempool", test, chain);
		if (mempoolLink) {
			mempoolLink.setAttribute("href", mempoolEp.push);
			mempoolLink.textContent = (chain === "mutinynet") ? "mutinynet.com ↗" : (test ? ("mempool.space (" + chain + ") ↗") : "mempool.space ↗");
		}
		var showMulti = !test || chain === "testnet3";
		var extraLinks = [
			{ el: blockstreamLink, key: "blockstream" },
			{ el: blockchainLink, key: "blockchain" },
			{ el: blockchairLink, key: "blockchair" }
		];
		for (var eIdx = 0; eIdx < extraLinks.length; eIdx++) {
			var item = extraLinks[eIdx];
			if (!item.el) continue;
			if (showMulti) {
				var epItem = resolveNodeEndpoints(item.key, test, chain);
				item.el.setAttribute("href", epItem.push);
			}
			item.el.style.display = showMulti ? "inline" : "none";
			if (item.el.previousElementSibling && item.el.previousElementSibling.tagName === "SPAN") {
				item.el.previousElementSibling.style.display = showMulti ? "inline" : "none";
			}
		}
	}

	function updateBroadcastPreview() {
		var hexInput = document.getElementById("txbroadcasthex");
		var previewEl = document.getElementById("txbroadcastpreview");
		if (!hexInput || !previewEl || !global.TxSigner) return;

		var raw = String(hexInput.value || "").trim();
		if (!raw) {
			previewEl.innerHTML = "";
			previewEl.className = "tx-broadcast-preview";
			previewEl.style.display = "none";
			return;
		}

		try {
			var curTestnet = isTestnet();
			var info = global.TxSigner.inspectRawTx(raw, curTestnet);
			var kind = info.isSegWit ? t("txMetaSegwit") : t("txMetaLegacy");
			var btc = global.TxSigner.formatSatsToBtc(info.totalOutputSats);
			var outHtml = "";
			var unusualReasons = [];
			if (info.locktime > 0) {
				unusualReasons.push("nLockTime=" + info.locktime);
			}
			if (info.outputs && info.outputs.length) {
				outHtml += '<div class="tx-preview-outputs"><div class="tx-preview-out-label">' + escapeHtml(t("txBroadcastPreviewOutputs")) + "</div>";
				for (var oi = 0; oi < info.outputs.length; oi++) {
					var o = info.outputs[oi];
					var isUnusual = (o.type === "UNKNOWN" || (o.type === "OP_RETURN" && o.valueSats > 0));
					if (o.type === "UNKNOWN") unusualReasons.push("UNKNOWN script");
					if (o.type === "OP_RETURN" && o.valueSats > 0) unusualReasons.push("OP_RETURN burn (" + o.valueSats + " sat)");
					var addrText = o.address || ("[" + o.type + "]");
					outHtml += '<div class="tx-preview-out-row' + (isUnusual ? " is-unusual" : "") + '"><code>' + escapeHtml(addrText) + '</code><span>' + escapeHtml(global.TxSigner.formatSatsToBtc(o.valueSats)) + " BTC</span></div>";
				}
				outHtml += "</div>";
			}
			var warnHtml = unusualReasons.length
				? '<div class="tx-preview-warn">' + escapeHtml(t("txBroadcastWarnUnusual", { detail: unusualReasons.join(", ") })) + "</div>"
				: "";
			previewEl.className = "tx-broadcast-preview valid";
			previewEl.style.display = "block";
			previewEl.innerHTML =
				'<div class="tx-preview-title">' + escapeHtml(t("txBroadcastPreviewTitle")) + ' · <span class="tx-preview-net">' + escapeHtml(t("txBroadcastTargetNet", { net: getActiveNetworkDisplay() })) + "</span></div>" +
				'<div class="tx-preview-txid">TXID: <code>' + escapeHtml(info.txid) + "</code></div>" +
				'<div class="tx-preview-meta">' + escapeHtml(t("txBroadcastPreviewMeta", {
					kind: kind,
					ins: info.inputCount,
					outs: info.outputCount,
					btc: btc,
					size: info.size,
					vsize: info.vsize
				})) + "</div>" +
				outHtml +
				warnHtml;
		} catch (e) {
			previewEl.className = "tx-broadcast-preview invalid";
			previewEl.style.display = "block";
			previewEl.textContent = t("txBroadcastPreviewInvalid");
		}
	}

	function renderBroadcastResult() {
		var box = document.getElementById("txbroadcastresult");
		if (!box) return;
		if (!lastBroadcastState) {
			box.innerHTML = "";
			box.className = "tx-broadcast-result";
			box.style.display = "none";
			return;
		}
		box.style.display = "block";
		if (lastBroadcastState.ok) {
			var resTestnet = (lastBroadcastState.isTestnet !== undefined) ? !!lastBroadcastState.isTestnet : isTestnet();
			var resChain = lastBroadcastState.chain || (resTestnet ? getTestChain() : "mainnet");
			var ep = resolveNodeEndpoints(lastBroadcastState.nodeKey, resTestnet, resChain);
			var explorerUrl = ep.explorer + encodeURIComponent(lastBroadcastState.txid);
			box.className = "tx-broadcast-result success";
			box.innerHTML =
				'<div class="tx-br-msg">' + escapeHtml(t("txBroadcastSuccess")) + "</div>" +
				'<div class="tx-br-txid-row">' +
					'<code class="tx-br-txid">' + escapeHtml(lastBroadcastState.txid) + "</code>" +
					'<a class="tx-br-link" href="' + escapeHtml(explorerUrl) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(t("txBroadcastViewExplorer")) + "</a>" +
				"</div>";
		} else {
			box.className = "tx-broadcast-result error";
			box.textContent = t("txBroadcastFailed") + lastBroadcastState.error;
		}
	}

	function handleBroadcast() {
		var hexInput = document.getElementById("txbroadcasthex");
		var nodeSelect = document.getElementById("txbroadcastnode");
		var btn = document.getElementById("txbroadcastbtn");
		var btnLabel = document.getElementById("txbroadcastbtnlabel");
		if (!hexInput) return;

		var rawHex = String(hexInput.value || "").replace(/\s+/g, "").toLowerCase();
		if (!rawHex) {
			lastBroadcastState = { ok: false, error: t("txBroadcastEmptyErr") };
			renderBroadcastResult();
			return;
		}

		var reqTestnet = isTestnet();
		var activeChain = reqTestnet ? getTestChain() : "mainnet";
		var reqEpoch = networkEpoch;

		// 若该 Raw TX 是本会话在其他网络/测试链下签名的，强制阻止跨网广播
		var signedOrigin = signedTxNetworks[rawHex];
		if (signedOrigin && (signedOrigin.isTestnet !== reqTestnet || signedOrigin.chain !== activeChain)) {
			lastBroadcastState = { ok: false, error: t("txErrBroadcastNetworkMismatch") };
			renderBroadcastResult();
			return;
		}

		var expectedTxid = "";
		if (global.TxSigner) {
			try {
				expectedTxid = global.TxSigner.inspectRawTx(rawHex, reqTestnet).txid;
			} catch (e) {
				lastBroadcastState = { ok: false, error: t("txBroadcastPreviewInvalid") };
				renderBroadcastResult();
				return;
			}
		}

		var nodeKey = (nodeSelect && API_NODES[nodeSelect.value]) ? nodeSelect.value : "mempool";
		if (!reqTestnet && !MAINNET_PROVIDER_KEYS[nodeKey]) {
			nodeKey = "mempool";
		}

		if (btn) btn.disabled = true;
		if (btnLabel) btnLabel.textContent = t("txBroadcasting");
		lastBroadcastState = null;
		renderBroadcastResult();

		broadcastByProvider(nodeKey, rawHex, expectedTxid, reqTestnet, activeChain).then(function (result) {
			if (reqEpoch !== networkEpoch) return;
			if (result.ok) {
				lastBroadcastState = { ok: true, txid: result.txid, nodeKey: nodeKey, isTestnet: reqTestnet, chain: activeChain };
			} else {
				lastBroadcastState = { ok: false, error: result.error };
			}
			renderBroadcastResult();
		}).catch(function (err) {
			if (reqEpoch !== networkEpoch) return;
			lastBroadcastState = { ok: false, error: (err && err.message) ? err.message : String(err) };
			renderBroadcastResult();
		}).then(function () {
			if (reqEpoch !== networkEpoch) return;
			if (btn) btn.disabled = false;
			if (btnLabel) {
				btnLabel.textContent = isTestnet()
					? t("txBroadcastBtnTest", { net: getActiveNetworkDisplay() })
					: t("txBroadcastBtnMain");
			}
		});
	}

	// ===== 国际化刷新 =====
	function updateDynamicI18n() {
		var txArea = document.getElementById("txarea");
		if (!txArea) return;

		var dynamicLabels = txArea.querySelectorAll ? txArea.querySelectorAll("[data-tx-i18n]") : [];
		for (var i = 0; i < dynamicLabels.length; i++) {
			dynamicLabels[i].textContent = t(dynamicLabels[i].getAttribute("data-tx-i18n"));
		}

		var txidInputs = txArea.querySelectorAll ? txArea.querySelectorAll(".tx-in-txid") : [];
		for (var j = 0; j < txidInputs.length; j++) {
			txidInputs[j].setAttribute("placeholder", t("txInputTxidPlaceholder"));
		}

		var voutInputs = txArea.querySelectorAll ? txArea.querySelectorAll(".tx-in-vout") : [];
		for (var v = 0; v < voutInputs.length; v++) {
			voutInputs[v].setAttribute("title", t("txInputVoutHint"));
		}

		var selects = txArea.querySelectorAll ? txArea.querySelectorAll(".tx-in-type") : [];
		for (var k = 0; k < selects.length; k++) {
			var opt1 = selects[k].querySelector('option[value="p2wpkh"]');
			var opt2 = selects[k].querySelector('option[value="p2pkh"]');
			if (opt1) opt1.textContent = t("txTypeP2wpkh");
			if (opt2) opt2.textContent = t("txTypeP2pkh");
		}

		var addrInputs = txArea.querySelectorAll ? txArea.querySelectorAll(".tx-out-addr") : [];
		for (var b = 0; b < addrInputs.length; b++) {
			addrInputs[b].setAttribute("placeholder", t("txOutputAddressPlaceholder"));
		}

		var fillBtns = txArea.querySelectorAll ? txArea.querySelectorAll(".tx-fill-rem-btn") : [];
		for (var c = 0; c < fillBtns.length; c++) fillBtns[c].textContent = t("txFillRemaining");

		var rmBtns = txArea.querySelectorAll ? txArea.querySelectorAll(".tx-remove-btn") : [];
		for (var d = 0; d < rmBtns.length; d++) rmBtns[d].textContent = t("txRemoveRow");

		onWifChanged();
		updateSummary();
		renderPrepFees();
		if (prepState.utxos.length) renderPrepUtxos();
		updatePrepSummary();
		if (prepState.lastBillJson) renderPrepBillResult(prepState.lastBillJson);
		if (lastSignedResult) renderSignedResult(lastSignedResult);
		updateEnvNotices();
		updateBroadcastPreview();
		renderBroadcastResult();
		resetCopyButtons();
	}

	function init() {
		try {
			if (global.top && global.self && global.self !== global.top) return;
		} catch (e) {
			return;
		}
		var txArea = document.getElementById("txarea");
		if (!txArea) return;

		prepState.isTestnet = isTestnet();
		prepState.chain = isTestnet() ? getTestChain() : "mainnet";

		// 顶部标签页
		var tabBrain = document.getElementById("tabbrainwallet");
		var tabTx = document.getElementById("tabtxsigner");
		if (tabBrain) tabBrain.addEventListener("click", function () { switchTab("brain"); });
		if (tabTx) tabTx.addEventListener("click", function () { switchTab("tx"); });

		var useForSignBtn = document.getElementById("brainuseforsign");
		if (useForSignBtn) {
			useForSignBtn.addEventListener("click", function () {
				switchTab("tx");
				switchStep("sign");
				loadFromBrainWallet(false);
			});
		}

		// 三步切换
		var stepPrepBtn = document.getElementById("txstepbtnprep");
		var stepSignBtn = document.getElementById("txstepbtnsign");
		var stepBroadBtn = document.getElementById("txstepbtnbroad");
		if (stepPrepBtn) stepPrepBtn.addEventListener("click", function () { switchStep("prep"); });
		if (stepSignBtn) stepSignBtn.addEventListener("click", function () { switchStep("sign"); });
		if (stepBroadBtn) stepBroadBtn.addEventListener("click", function () { switchStep("broad"); });

		// 步骤 ① 事件
		var prepAddrInput = document.getElementById("txprepaddr");
		if (prepAddrInput) {
			prepAddrInput.addEventListener("input", function () {
				var v = String(this.value || "").trim();
				if (v && global.TxSigner && global.TxSigner.looksLikeWif && global.TxSigner.looksLikeWif(v)) {
					this.value = "";
					showPrepError("txpreperror", t("txErrWifInPublicField"));
				}
			});
		}
		var prepFetchBtn = document.getElementById("txprepfetchbtn");
		if (prepFetchBtn) prepFetchBtn.addEventListener("click", handlePrepFetch);

		var prepFillBrain = document.getElementById("txprepfillbrain");
		if (prepFillBrain) {
			prepFillBrain.addEventListener("click", function () {
				var wallet = (global.BrainWallet && typeof global.BrainWallet.getLastWallet === "function")
					? global.BrainWallet.getLastWallet()
					: null;
				var addrInput = document.getElementById("txprepaddr");
				if (!wallet || (!wallet.segwitAddress && !wallet.address)) {
					showPrepError("txpreperror", t("txNoBrainWalletYet"));
					return;
				}
				showPrepError("txpreperror", "");
				if (addrInput) {
					addrInput.value = wallet.segwitAddress || wallet.address;
				}
			});
		}

		var prepSelectAll = document.getElementById("txprepselectall");
		if (prepSelectAll) {
			prepSelectAll.addEventListener("click", function () {
				var total = prepState.utxos.length;
				if (!total) return;
				var maxIn = getMaxPrepInputs();
				var maxSelectable = Math.min(total, maxIn);
				var checkedCount = getPrepCheckedCount();
				if (checkedCount >= maxSelectable) {
					for (var i = 0; i < total; i++) prepState.utxos[i].checked = false;
				} else {
					for (var j = 0; j < total && checkedCount < maxSelectable; j++) {
						if (!prepState.utxos[j].checked) {
							prepState.utxos[j].checked = true;
							checkedCount++;
						}
					}
				}
				showPrepError("txprepbuilderr", "");
				clearPrepBillResult();
				syncPrepUtxoSelectionUI();
				updatePrepSummary();
			});
		}

		var prepOutList = document.getElementById("txprepoutlist");
		if (prepOutList) {
			prepOutList.innerHTML = "";
			prepOutList.appendChild(createOutputRow({ isPrep: true }));
		}
		var prepAddOut = document.getElementById("txprepaddout");
		if (prepAddOut && prepOutList) {
			prepAddOut.addEventListener("click", function () {
				prepOutList.appendChild(createOutputRow({ isPrep: true }));
				refreshRowIndices();
				clearPrepBillResult();
				updatePrepSummary();
			});
		}
		var prepRbf = document.getElementById("txpreprbf");
		if (prepRbf) {
			prepRbf.addEventListener("change", function () {
				clearPrepBillResult();
			});
		}
		var prepBuildBtn = document.getElementById("txprepbuildbtn");
		if (prepBuildBtn) prepBuildBtn.addEventListener("click", handlePrepBuildBill);

		var prepCopyBill = document.getElementById("txprepcopybill");
		if (prepCopyBill) {
			prepCopyBill.addEventListener("click", function () {
				var el = document.getElementById("txprepbilljson");
				if (el) copyText((el.textContent || "").trim(), prepCopyBill);
			});
		}
		var prepSendToSign = document.getElementById("txprepsendtosign");
		if (prepSendToSign) {
			prepSendToSign.addEventListener("click", function () {
				if (prepState.lastBillJson) {
					switchStep("sign");
					importBillJson(prepState.lastBillJson);
				}
			});
		}

		// 步骤 ② 事件
		var loadWifBtn = document.getElementById("txloadbrainwif");
		if (loadWifBtn) loadWifBtn.addEventListener("click", function () { loadFromBrainWallet(false); });

		var wifInput = document.getElementById("txwif");
		if (wifInput) {
			wifInput.addEventListener("input", function () {
				loadedFromBrainNotice = false;
				onWifChanged();
			});
			wifInput.addEventListener("change", onWifChanged);
		}

		var wifShow = document.getElementById("txwifshow");
		if (wifShow && wifInput) {
			wifShow.addEventListener("change", function () {
				wifInput.setAttribute("type", this.checked ? "text" : "password");
			});
		}

		var impBtn = document.getElementById("tximportbillbtn");
		if (impBtn) impBtn.addEventListener("click", function () { importBillJson(); });

		var impClear = document.getElementById("tximportclearbtn");
		if (impClear) impClear.addEventListener("click", clearImportedBill);

		// 粘贴即自动尝试解析合法 JSON 账单
		var impInput = document.getElementById("tximportbillinput");
		if (impInput) {
			impInput.addEventListener("paste", function () {
				if (global.setTimeout) {
					global.setTimeout(function () {
						var v = String(impInput.value || "").trim();
						if (v.charAt(0) === "{" && v.indexOf('"bbw-tx"') !== -1) {
							importBillJson(v);
						}
					}, 30);
				}
			});
		}

		var manualToggle = document.getElementById("txmanualtoggle");
		if (manualToggle) {
			manualToggle.addEventListener("click", function () {
				var isOpen = manualToggle.getAttribute("aria-expanded") === "true";
				setManualDrawerOpen(!isOpen);
			});
		}

		var helpBtn = document.getElementById("txmanualhelpbtn");
		if (helpBtn) helpBtn.addEventListener("click", openHelpModal);
		var helpCloseX = document.getElementById("txhelpclosex");
		if (helpCloseX) helpCloseX.addEventListener("click", closeHelpModal);
		var helpCloseBtn = document.getElementById("txhelpclosebtn");
		if (helpCloseBtn) helpCloseBtn.addEventListener("click", closeHelpModal);
		var helpModal = document.getElementById("txhelpmodal");
		if (helpModal) {
			helpModal.addEventListener("click", function (ev) {
				if (ev.target === helpModal) closeHelpModal();
			});
		}
		if (document.addEventListener) {
			document.addEventListener("keydown", function (ev) {
				if (ev.key === "Escape") closeHelpModal();
			});
		}

		var syncTypeBtn = document.getElementById("txsyncaddrtype");
		if (syncTypeBtn) syncTypeBtn.addEventListener("click", function () { syncInputScriptTypes(true); });

		var unitBtc = document.getElementById("txunitbtc");
		var unitSat = document.getElementById("txunitsat");
		if (unitBtc) unitBtc.addEventListener("click", function () { setUnit("btc"); });
		if (unitSat) unitSat.addEventListener("click", function () { setUnit("sat"); });

		var inList = document.getElementById("txinputslist");
		if (inList) {
			inList.innerHTML = "";
			inList.appendChild(createInputRow());
		}
		var addInBtn = document.getElementById("txaddinput");
		if (addInBtn && inList) {
			addInBtn.addEventListener("click", function () {
				inList.appendChild(createInputRow());
				refreshRowIndices();
				syncInputScriptTypes(false);
				updateSummary();
			});
		}

		var outList = document.getElementById("txoutputslist");
		if (outList) {
			outList.innerHTML = "";
			outList.appendChild(createOutputRow({ isPrep: false }));
		}
		var addOutBtn = document.getElementById("txaddoutput");
		if (addOutBtn && outList) {
			addOutBtn.addEventListener("click", function () {
				outList.appendChild(createOutputRow({ isPrep: false }));
				refreshRowIndices();
				updateSummary();
			});
		}

		var ackBox = document.getElementById("txhighfeeack");
		if (ackBox) ackBox.addEventListener("change", syncSignButtonLock);

		var signBtn = document.getElementById("txsignbtn");
		if (signBtn) signBtn.addEventListener("click", handleSign);

		var clearBtn = document.getElementById("txclearbtn");
		if (clearBtn) clearBtn.addEventListener("click", clearSignForm);

		var fillBroadcastBtn = document.getElementById("txfillbroadcast");
		if (fillBroadcastBtn) {
			fillBroadcastBtn.addEventListener("click", function () {
				var bHex = document.getElementById("txbroadcasthex");
				if (bHex && lastSignedResult) {
					bHex.value = lastSignedResult.rawHex;
					lastBroadcastState = null;
					renderBroadcastResult();
					updateBroadcastPreview();
					switchStep("broad");
				}
			});
		}

		var copyTxidBtn = document.getElementById("txcopytxid");
		if (copyTxidBtn) {
			copyTxidBtn.addEventListener("click", function () {
				var el = document.getElementById("txsignedtxid");
				if (el) copyText((el.textContent || "").trim(), copyTxidBtn);
			});
		}

		var copyHexBtn = document.getElementById("txcopyhex");
		if (copyHexBtn) {
			copyHexBtn.addEventListener("click", function () {
				var el = document.getElementById("txsignedhex");
				if (el) copyText((el.textContent || "").trim(), copyHexBtn);
			});
		}

		var copyJsonBtn = document.getElementById("txcopyjson");
		if (copyJsonBtn) {
			copyJsonBtn.addEventListener("click", function () {
				var el = document.getElementById("txsignedjson");
				if (el) copyText((el.textContent || "").trim(), copyJsonBtn);
			});
		}

		// 步骤 ③ 事件
		var broadcastHex = document.getElementById("txbroadcasthex");
		if (broadcastHex) {
			var onBroadcastHexEdited = function () {
				lastBroadcastState = null;
				renderBroadcastResult();
				updateBroadcastPreview();
			};
			broadcastHex.addEventListener("input", onBroadcastHexEdited);
			broadcastHex.addEventListener("change", onBroadcastHexEdited);
		}
		var broadcastBtn = document.getElementById("txbroadcastbtn");
		if (broadcastBtn) broadcastBtn.addEventListener("click", handleBroadcast);

		if (global.addEventListener) {
			global.addEventListener("online", updateEnvNotices);
			global.addEventListener("offline", updateEnvNotices);
			global.addEventListener("pagehide", function () {
				abortInFlightRequests();
				clearSignForm();
			});
		}

		if (global.I18n && typeof global.I18n.onChange === "function") {
			global.I18n.onChange(updateDynamicI18n);
		}

		if (global.BrainWallet && typeof global.BrainWallet.onNetworkChange === "function") {
			global.BrainWallet.onNetworkChange(function (ev) {
				// 递增 epoch 并立即中止所有在途网络请求，彻底杜绝跨链数据串写
				networkEpoch++;
				abortInFlightRequests();

				// 切换网络或测试链时，彻底重置步骤 ① 与步骤 ③ 的链上查询与待广播数据
				prepState.address = "";
				prepState.isTestnet = isTestnet();
				prepState.chain = isTestnet() ? getTestChain() : "mainnet";
				prepState.utxos = [];
				prepState.lastFees = null;
				prepState.lastBillJson = "";
				var utxoBox = document.getElementById("txpreputxobox");
				var utxoListEl = document.getElementById("txpreputxolist");
				var builder = document.getElementById("txprepbuilder");
				var billRes = document.getElementById("txprepbillresult");
				var billJsonEl = document.getElementById("txprepbilljson");
				var billQrEl = document.getElementById("txprepbillqr");
				var billQrMetaEl = document.getElementById("txprepbillqrmeta");
				var feesEl = document.getElementById("txprepfees");
				if (utxoBox) utxoBox.style.display = "none";
				if (utxoListEl) utxoListEl.innerHTML = "";
				syncPrepUtxoSelectionUI();
				if (builder) builder.style.display = "none";
				if (billRes) billRes.classList.remove("visible");
				if (billJsonEl) billJsonEl.textContent = "";
				if (billQrEl) billQrEl.innerHTML = "";
				if (billQrMetaEl) billQrMetaEl.textContent = "";
				if (feesEl) {
					feesEl.textContent = "";
					feesEl.style.display = "none";
				}
				// 恢复在途查询/广播按钮的可用状态，防止旧网络的慢请求锁死新网络按钮
				var pFetchBtn = document.getElementById("txprepfetchbtn");
				var pFetchLbl = document.getElementById("txprepfetchlabel");
				if (pFetchBtn) pFetchBtn.disabled = false;
				if (pFetchLbl) pFetchLbl.textContent = t("txPrepFetchBtn");
				var brBtn = document.getElementById("txbroadcastbtn");
				var brLbl = document.getElementById("txbroadcastbtnlabel");
				if (brBtn) brBtn.disabled = false;
				if (brLbl) {
					brLbl.textContent = isTestnet()
						? t("txBroadcastBtnTest", { net: getActiveNetworkDisplay() })
						: t("txBroadcastBtnMain");
				}
				showPrepError("txpreperror", "");
				showPrepError("txprepbuilderr", "");
				var prepWarnEl = document.getElementById("txprephighfeewarn");
				if (prepWarnEl) {
					prepWarnEl.textContent = "";
					prepWarnEl.style.display = "none";
				}

				var pOutList = document.getElementById("txprepoutlist");
				if (pOutList) {
					pOutList.innerHTML = "";
					pOutList.appendChild(createOutputRow({ isPrep: true }));
				}

				var bHex = document.getElementById("txbroadcasthex");
				if (bHex) bHex.value = "";
				updateBroadcastPreview();
				lastBroadcastState = null;
				renderBroadcastResult();

				// 无论主网↔测试网切换还是测试网内部切链（如 Testnet4→Mutinynet），都清空待签名账单与已签名结果，防止跨链混签
				importedFromAddress = "";
				importedBillMissingFrom = false;
				var impIn = document.getElementById("tximportbillinput");
				if (impIn) impIn.value = "";
				var impSt = document.getElementById("tximportstatus");
				if (impSt) {
					impSt.textContent = "";
					impSt.style.display = "none";
				}
				var signInList = document.getElementById("txinputslist");
				if (signInList) {
					signInList.innerHTML = "";
					signInList.appendChild(createInputRow());
				}
				var signOutList = document.getElementById("txoutputslist");
				if (signOutList) {
					signOutList.innerHTML = "";
					signOutList.appendChild(createOutputRow({ isPrep: false }));
				}
				lastSignedResult = null;
				hideSignedResult();
				clearSignError();

				if (ev && ev.networkChanged) {
					// 跨越主网 ↔ 测试网边界：无条件彻底擦除观察地址与签名私钥（绝不跨网继承或自动重载任何密钥！）
					var pAddr = document.getElementById("txprepaddr");
					if (pAddr) pAddr.value = "";
					loadedFromBrainNotice = false;
					currentKeyInfo = null;
					var wInput = document.getElementById("txwif");
					var wShow = document.getElementById("txwifshow");
					if (wInput) {
						wInput.value = "";
						wInput.setAttribute("type", "password");
					}
					if (wShow) wShow.checked = false;
					onWifChanged();
					switchStep(getDefaultStep());
				}
				refreshRowIndices();
				updateSummary();
				updatePrepSummary();
				updateEnvNotices();
			});
		}

		refreshRowIndices();
		switchStep(getDefaultStep());
		setManualDrawerOpen(false);
		updateSummary();
		updateEnvNotices();
	}

	global.TxUI = {
		switchTab: switchTab,
		switchStep: switchStep,
		setManualDrawerOpen: setManualDrawerOpen,
		openHelpModal: openHelpModal,
		closeHelpModal: closeHelpModal,
		loadFromBrainWallet: loadFromBrainWallet,
		importBillJson: importBillJson,
		setUnit: setUnit,
		fetchUtxosByProvider: fetchUtxosByProvider,
		broadcastByProvider: broadcastByProvider,
		resolveNodeEndpoints: resolveNodeEndpoints,
		sanitizeApiUtxos: sanitizeApiUtxos,
		handleSign: handleSign,
		handleBroadcast: handleBroadcast,
		clearSignForm: clearSignForm,
		init: init
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init);
	} else {
		init();
	}
})(window);
