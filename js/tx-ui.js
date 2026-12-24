/**
 * 离线交易签名 & 链上广播界面控制模块
 * - 负责主卡片顶部标签页切换（脑钱包 <-> 离线签名 & 广播）
 * - 支持一键载入脑钱包页已生成的私钥，或手动输入任意 WIF 私钥
 * - 支持多输入 UTXO / 多输出（含自动找零与余额填充）、离线签名、高容量二维码渲染
 * - 支持联网设备粘贴 Raw TX Hex 离线预解析核对，并仅在用户主动点击时向公共比特币节点广播
 */
(function (global) {
	var BROADCAST_NODES = {
		mempool: {
			mainnetApi: "https://mempool.space/api/tx",
			testnetApi: "https://mempool.space/testnet/api/tx",
			mainnetExplorer: "https://mempool.space/tx/",
			testnetExplorer: "https://mempool.space/testnet/tx/",
			mainnetPush: "https://mempool.space/tx/push",
			testnetPush: "https://mempool.space/testnet/tx/push"
		},
		blockstream: {
			mainnetApi: "https://blockstream.info/api/tx",
			testnetApi: "https://blockstream.info/testnet/api/tx",
			mainnetExplorer: "https://blockstream.info/tx/",
			testnetExplorer: "https://blockstream.info/testnet/tx/",
			mainnetPush: "https://blockstream.info/tx/push",
			testnetPush: "https://blockstream.info/testnet/tx/push"
		}
	};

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
		SEGWIT_REQUIRES_COMPRESSED: "txErrSegwitCompressed",
		ADDRESS_EMPTY: "txErrAddressEmpty",
		ADDRESS_INVALID: "txErrAddressInvalid",
		ADDRESS_NETWORK_MISMATCH: "txErrAddressNetwork",
		INVALID_OUTPUT_AMOUNT: "txErrInvalidOutputAmount",
		INSUFFICIENT_FUNDS: "txErrInsufficientFunds"
	};

	var currentTab = "brain";
	var currentUnit = "btc"; // "btc" | "sat"
	var currentKeyInfo = null;
	var lastSignedResult = null;
	var lastBroadcastState = null; // { ok: boolean, txid?: string, error?: string, nodeKey?: string }
	var loadedFromBrainNotice = false;
	var copyTimers = [];

	function t(key, params) {
		if (global.I18n && typeof global.I18n.t === "function") {
			return global.I18n.t(key, params);
		}
		return key;
	}

	function isTestnet() {
		return typeof Bitcoin !== "undefined" && Bitcoin.Address && Bitcoin.Address.networkVersion === 0x6F;
	}

	function formatError(err) {
		if (!err) return "";
		var code = err.code || "";
		var key = ERROR_KEY_MAP[code];
		if (key) {
			return t(key, { detail: err.detail || "" });
		}
		return t("txErrSignFailed", { detail: err.message || String(err) });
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

	// ===== 标签页切换 =====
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

			// 如果私钥栏为空且脑钱包已生成私钥，自动载入以顺畅衔接
			var wifInput = document.getElementById("txwif");
			if (wifInput && !String(wifInput.value || "").trim()) {
				loadFromBrainWallet(true);
			}
			updateBroadcastEnvNotice();
		} else {
			txArea.classList.add("tab-hidden");
			brainArea.classList.remove("tab-hidden");
			tabTx.classList.remove("active");
			tabTx.setAttribute("aria-selected", "false");
			tabBrain.classList.add("active");
			tabBrain.setAttribute("aria-selected", "true");
		}
	}

	function loadFromBrainWallet(silent) {
		var wifInput = document.getElementById("txwif");
		if (!wifInput) return false;
		var wallet = (global.BrainWallet && typeof global.BrainWallet.getLastWallet === "function")
			? global.BrainWallet.getLastWallet()
			: null;
		if (!wallet || !wallet.privateKeyWif) {
			if (!silent) {
				showSignError(t("txNoBrainWalletYet"));
			}
			return false;
		}
		wifInput.value = wallet.privateKeyWif;
		loadedFromBrainNotice = true;
		clearSignError();
		onWifChanged();
		return true;
	}

	// ===== WIF 私钥解析与展示 =====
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
			syncInputScriptTypes();
			updateSummary();
			return;
		}

		try {
			currentKeyInfo = global.TxSigner.parseWif(raw, isTestnet());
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

		syncInputScriptTypes();
		updateSummary();
	}

	function syncInputScriptTypes() {
		var list = document.getElementById("txinputslist");
		if (!list || !list.querySelectorAll) return;
		var selects = list.querySelectorAll(".tx-in-type");
		var forceLegacy = !!(currentKeyInfo && !currentKeyInfo.compressed);
		for (var i = 0; i < selects.length; i++) {
			var sel = selects[i];
			var segOpt = sel.querySelector ? sel.querySelector('option[value="p2wpkh"]') : null;
			if (segOpt) {
				segOpt.disabled = forceLegacy;
			}
			if (forceLegacy && sel.value === "p2wpkh") {
				sel.value = "p2pkh";
			}
		}
	}

	// ===== 动态输入 / 输出行管理 =====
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
					'<input type="text" class="text-input tx-mono-input tx-in-txid" autocomplete="off" spellcheck="false" placeholder="' + escapeHtml(t("txInputTxidPlaceholder")) + '" value="' + escapeHtml(defaults.txid || "") + '">' +
				'</div>' +
				'<div class="tx-field tx-span-vout">' +
					'<label class="tx-sublabel" data-tx-i18n="txInputVout">' + escapeHtml(t("txInputVout")) + '</label>' +
					'<input type="number" min="0" step="1" class="text-input tx-mono-input tx-in-vout" value="' + escapeHtml(defaults.vout !== undefined ? String(defaults.vout) : "0") + '">' +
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
			inputs[i].addEventListener("input", updateSummary);
			inputs[i].addEventListener("change", updateSummary);
		}
		var rmBtn = row.querySelector(".tx-remove-btn");
		if (rmBtn) {
			rmBtn.addEventListener("click", function () {
				var list = document.getElementById("txinputslist");
				if (list && list.children.length > 1) {
					list.removeChild(row);
					refreshRowIndices();
					updateSummary();
				}
			});
		}
		return row;
	}

	function createOutputRow(defaults) {
		defaults = defaults || {};
		var row = document.createElement("div");
		row.className = "tx-item-card tx-output-row";
		var unitTag = (currentUnit === "sat") ? "sat" : "BTC";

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
					'<input type="text" class="text-input tx-mono-input tx-out-addr" autocomplete="off" spellcheck="false" placeholder="' + escapeHtml(t("txOutputAddressPlaceholder")) + '" value="' + escapeHtml(defaults.address || "") + '">' +
				'</div>' +
				'<div class="tx-field tx-span-outamt">' +
					'<div class="tx-sublabel-row">' +
						'<label class="tx-sublabel"><span data-tx-i18n="txOutputAmount">' + escapeHtml(t("txOutputAmount")) + '</span> (<span class="tx-unit-tag">' + unitTag + '</span>)</label>' +
						'<button type="button" class="btn btn-mini tx-fill-rem-btn">' + escapeHtml(t("txFillRemaining")) + '</button>' +
					'</div>' +
					'<input type="text" inputmode="decimal" class="text-input tx-mono-input tx-out-amount" autocomplete="off" placeholder="' + (currentUnit === "sat" ? "90000" : "0.0009") + '" value="' + escapeHtml(defaults.amount || "") + '">' +
				'</div>' +
			'</div>';

		var addrInput = row.querySelector(".tx-out-addr");
		var amtInput = row.querySelector(".tx-out-amount");
		var fillBtn = row.querySelector(".tx-fill-rem-btn");
		var rmBtn = row.querySelector(".tx-remove-btn");

		if (addrInput) {
			addrInput.addEventListener("input", function () {
				updateOutputAddrTag(row);
				updateSummary();
			});
		}
		if (amtInput) {
			amtInput.addEventListener("input", updateSummary);
		}
		if (fillBtn) {
			fillBtn.addEventListener("click", function () {
				fillRemainingForOutput(row);
			});
		}
		if (rmBtn) {
			rmBtn.addEventListener("click", function () {
				var list = document.getElementById("txoutputslist");
				if (list && list.children.length > 1) {
					list.removeChild(row);
					refreshRowIndices();
					updateSummary();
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

	function refreshRowIndices() {
		var inList = document.getElementById("txinputslist");
		if (inList && inList.children) {
			var inCount = inList.children.length;
			for (var i = 0; i < inCount; i++) {
				var r = inList.children[i];
				var idxEl = r.querySelector(".tx-item-index");
				if (idxEl) idxEl.textContent = "#" + (i + 1);
				var rm = r.querySelector(".tx-remove-btn");
				if (rm) rm.style.display = (inCount > 1) ? "inline-flex" : "none";
			}
		}
		var outList = document.getElementById("txoutputslist");
		if (outList && outList.children) {
			var outCount = outList.children.length;
			for (var j = 0; j < outCount; j++) {
				var ro = outList.children[j];
				var idxO = ro.querySelector(".tx-item-index");
				if (idxO) idxO.textContent = "#" + (j + 1);
				var rmo = ro.querySelector(".tx-remove-btn");
				if (rmo) rmo.style.display = (outCount > 1) ? "inline-flex" : "none";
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
				inputs.push({
					row: r,
					txid: txid,
					vout: vout,
					valueSats: sats,
					scriptType: st
				});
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
				if (addr && global.TxSigner) {
					try {
						var decoded = global.TxSigner.addressToScriptPubKey(addr, isTestnet());
						addrType = decoded.type;
						dustLimit = decoded.dustLimit;
					} catch (e) { /* ignore live typing errors */ }
				}
				outputs.push({
					row: ro,
					address: addr,
					valueSats: oSats,
					type: addrType,
					dustLimit: dustLimit
				});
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
			currentKeyInfo ? currentKeyInfo.compressed : true
		);
		var estFee = Math.ceil(estVsize * feeRate);
		var remaining = totalIn - otherOut - estFee;
		var amtInput = targetRow.querySelector(".tx-out-amount");
		if (amtInput) {
			amtInput.value = formatSatsForInput(remaining > 0 ? remaining : 0);
		}
		updateSummary();
	}

	function addChangeOutput() {
		var outList = document.getElementById("txoutputslist");
		if (!outList) return;
		var changeAddr = "";
		if (currentKeyInfo) {
			changeAddr = (currentKeyInfo.compressed && currentKeyInfo.p2wpkhAddress)
				? currentKeyInfo.p2wpkhAddress
				: currentKeyInfo.p2pkhAddress;
		}
		var row = createOutputRow({ address: changeAddr });
		outList.appendChild(row);
		refreshRowIndices();
		fillRemainingForOutput(row);
	}

	function setUnit(newUnit) {
		if (newUnit !== "btc" && newUnit !== "sat") return;
		if (newUnit === currentUnit) return;
		var oldUnit = currentUnit;

		// 转换已有输入框的金额数值，保持精确聪值不变
		var amountInputs = document.querySelectorAll ? document.querySelectorAll("#txarea .tx-in-amount, #txarea .tx-out-amount") : [];
		currentUnit = newUnit;
		for (var i = 0; i < amountInputs.length; i++) {
			var inp = amountInputs[i];
			var sats = global.TxSigner ? global.TxSigner.parseAmountToSats(inp.value, oldUnit) : null;
			if (sats !== null) {
				inp.value = formatSatsForInput(sats);
			}
			inp.setAttribute("placeholder", newUnit === "sat" ? "100000" : "0.001");
		}

		var unitTags = document.querySelectorAll ? document.querySelectorAll("#txarea .tx-unit-tag") : [];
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

	// ===== 实时交易汇总与安全告警 =====
	function updateSummary() {
		if (!global.TxSigner) return;
		var inEl = document.getElementById("txsuminput");
		var outEl = document.getElementById("txsumoutput");
		var feeEl = document.getElementById("txsumfee");
		var sizeEl = document.getElementById("txsumsize");
		var warnEl = document.getElementById("txsafetywarn");
		if (!inEl || !outEl || !feeEl || !sizeEl) return;

		var rows = collectUiRows();
		var totalIn = 0;
		for (var i = 0; i < rows.inputs.length; i++) {
			if (rows.inputs[i].valueSats !== null) totalIn += rows.inputs[i].valueSats;
		}
		var totalOut = 0;
		var hasDust = false;
		for (var j = 0; j < rows.outputs.length; j++) {
			var o = rows.outputs[j];
			if (o.valueSats !== null) {
				totalOut += o.valueSats;
				if (o.valueSats > 0 && o.valueSats < o.dustLimit) {
					hasDust = true;
				}
			}
		}

		var fee = totalIn - totalOut;
		var estVsize = global.TxSigner.estimateVsize(
			rows.inputs,
			rows.outputs,
			currentKeyInfo ? currentKeyInfo.compressed : true
		);
		var estRate = (fee >= 0 && estVsize > 0) ? (Math.round((fee / estVsize) * 10) / 10) : 0;

		inEl.textContent = formatSatsDisplay(totalIn);
		outEl.textContent = formatSatsDisplay(totalOut);
		feeEl.textContent = (fee >= 0)
			? (fee.toLocaleString("en-US") + " sat")
			: ("-" + Math.abs(fee).toLocaleString("en-US") + " sat");
		feeEl.className = "tx-sum-val" + (fee < 0 ? " is-danger" : "");
		sizeEl.textContent = "~" + estVsize + " vB · " + estRate + " sat/vB";

		if (warnEl) {
			var warnings = [];
			if (totalIn > 0 && fee < 0) {
				warnings.push(t("txWarnInsufficient", { diff: Math.abs(fee).toLocaleString("en-US") }));
			} else if (totalIn > 0 && totalOut > 0 && (fee > 100000 || (fee / totalIn) > 0.1)) {
				var pct = Math.round((fee / totalIn) * 1000) / 10;
				warnings.push(t("txWarnHighFee", { fee: fee.toLocaleString("en-US"), pct: pct }));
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

	// ===== 执行离线签名 =====
	function handleSign() {
		clearSignError();
		if (!global.TxSigner) return;

		var wifInput = document.getElementById("txwif");
		var rbfCheckbox = document.getElementById("txrbf");
		var rows = collectUiRows();

		try {
			var res = global.TxSigner.signTransaction({
				wif: wifInput ? wifInput.value : "",
				isTestnet: isTestnet(),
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

			lastSignedResult = res;
			renderSignedResult(res);
		} catch (err) {
			lastSignedResult = null;
			hideSignedResult();
			showSignError(formatError(err));
		}
	}

	function renderSignedResult(res) {
		var area = document.getElementById("txresultarea");
		var txidEl = document.getElementById("txsignedtxid");
		var hexEl = document.getElementById("txsignedhex");
		var metaEl = document.getElementById("txsignedmeta");
		var qrBox = document.getElementById("txsignedqr");
		var qrMetaEl = document.getElementById("txsignedqrmeta");
		if (!area || !txidEl || !hexEl) return;

		txidEl.textContent = res.txid;
		hexEl.textContent = res.rawHex;

		if (metaEl) {
			var kind = res.isSegWit ? t("txMetaSegwit") : t("txMetaLegacy");
			metaEl.textContent =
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
		var txidEl = document.getElementById("txsignedtxid");
		if (txidEl) txidEl.textContent = "";
		var hexEl = document.getElementById("txsignedhex");
		if (hexEl) hexEl.textContent = "";
		var metaEl = document.getElementById("txsignedmeta");
		if (metaEl) metaEl.textContent = "";
		var qrBox = document.getElementById("txsignedqr");
		if (qrBox) qrBox.innerHTML = "";
		var qrMetaEl = document.getElementById("txsignedqrmeta");
		if (qrMetaEl) qrMetaEl.textContent = "";
	}

	function clearSignForm() {
		clearSignError();
		lastSignedResult = null;
		loadedFromBrainNotice = false;
		currentKeyInfo = null;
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

		var inList = document.getElementById("txinputslist");
		if (inList) {
			inList.innerHTML = "";
			inList.appendChild(createInputRow());
		}
		var outList = document.getElementById("txoutputslist");
		if (outList) {
			outList.innerHTML = "";
			outList.appendChild(createOutputRow());
		}
		refreshRowIndices();
		updateSummary();
	}

	// ===== 链上广播区（离线预解析 + 主动点击广播）=====
	function updateBroadcastEnvNotice() {
		var envEl = document.getElementById("txbroadcastenv");
		if (envEl) {
			var offline = (global.location && global.location.protocol === "file:") ||
				(global.navigator && global.navigator.onLine === false);
			envEl.textContent = offline ? t("txBroadcastEnvOffline") : t("txBroadcastEnvOnline");
			envEl.className = "tx-broadcast-env " + (offline ? "is-offline" : "is-online");
		}

		var mempoolLink = document.getElementById("txlinkmempool");
		var blockstreamLink = document.getElementById("txlinkblockstream");
		var test = isTestnet();
		if (mempoolLink) {
			mempoolLink.setAttribute("href", test ? BROADCAST_NODES.mempool.testnetPush : BROADCAST_NODES.mempool.mainnetPush);
		}
		if (blockstreamLink) {
			blockstreamLink.setAttribute("href", test ? BROADCAST_NODES.blockstream.testnetPush : BROADCAST_NODES.blockstream.mainnetPush);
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
			var info = global.TxSigner.inspectRawTx(raw);
			var kind = info.isSegWit ? t("txMetaSegwit") : t("txMetaLegacy");
			var btc = global.TxSigner.formatSatsToBtc(info.totalOutputSats);
			previewEl.className = "tx-broadcast-preview valid";
			previewEl.style.display = "block";
			previewEl.innerHTML =
				'<div class="tx-preview-title">' + escapeHtml(t("txBroadcastPreviewTitle")) + "</div>" +
				'<div class="tx-preview-txid">TXID: <code>' + escapeHtml(info.txid) + "</code></div>" +
				'<div class="tx-preview-meta">' + escapeHtml(t("txBroadcastPreviewMeta", {
					kind: kind,
					ins: info.inputCount,
					outs: info.outputCount,
					btc: btc,
					size: info.size,
					vsize: info.vsize
				})) + "</div>";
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
			var node = BROADCAST_NODES[lastBroadcastState.nodeKey] || BROADCAST_NODES.mempool;
			var explorerBase = isTestnet() ? node.testnetExplorer : node.mainnetExplorer;
			var explorerUrl = explorerBase + encodeURIComponent(lastBroadcastState.txid);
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

		// 广播前本地校验 Hex 格式
		if (global.TxSigner) {
			try {
				global.TxSigner.inspectRawTx(rawHex);
			} catch (e) {
				lastBroadcastState = { ok: false, error: t("txBroadcastPreviewInvalid") };
				renderBroadcastResult();
				return;
			}
		}

		var nodeKey = (nodeSelect && BROADCAST_NODES[nodeSelect.value]) ? nodeSelect.value : "mempool";
		var node = BROADCAST_NODES[nodeKey];
		var apiUrl = isTestnet() ? node.testnetApi : node.mainnetApi;

		if (btn) btn.disabled = true;
		if (btnLabel) btnLabel.textContent = t("txBroadcasting");
		lastBroadcastState = null;
		renderBroadcastResult();

		global.fetch(apiUrl, {
			method: "POST",
			headers: { "Content-Type": "text/plain" },
			body: rawHex
		}).then(function (resp) {
			return resp.text().then(function (text) {
				return { ok: resp.ok, status: resp.status, text: String(text || "").trim() };
			});
		}).then(function (result) {
			if (result.ok && /^[0-9a-fA-F]{64}$/.test(result.text)) {
				lastBroadcastState = { ok: true, txid: result.text.toLowerCase(), nodeKey: nodeKey };
			} else if (result.ok) {
				lastBroadcastState = { ok: true, txid: result.text, nodeKey: nodeKey };
			} else {
				lastBroadcastState = { ok: false, error: result.text || ("HTTP " + result.status) };
			}
			renderBroadcastResult();
		}).catch(function (err) {
			lastBroadcastState = { ok: false, error: (err && err.message) ? err.message : String(err) };
			renderBroadcastResult();
		}).then(function () {
			if (btn) btn.disabled = false;
			if (btnLabel) btnLabel.textContent = t("txBroadcastBtn");
		});
	}

	// ===== 国际化刷新 =====
	function updateDynamicI18n() {
		var txArea = document.getElementById("txarea");
		if (!txArea) return;

		// 更新动态行内的标签与占位符
		var inList = document.getElementById("txinputslist");
		if (inList && inList.querySelectorAll) {
			var subLabels = inList.querySelectorAll("[data-tx-i18n]");
			for (var i = 0; i < subLabels.length; i++) {
				subLabels[i].textContent = t(subLabels[i].getAttribute("data-tx-i18n"));
			}
			var txidInputs = inList.querySelectorAll(".tx-in-txid");
			for (var j = 0; j < txidInputs.length; j++) {
				txidInputs[j].setAttribute("placeholder", t("txInputTxidPlaceholder"));
			}
			var selects = inList.querySelectorAll(".tx-in-type");
			for (var k = 0; k < selects.length; k++) {
				var opt1 = selects[k].querySelector('option[value="p2wpkh"]');
				var opt2 = selects[k].querySelector('option[value="p2pkh"]');
				if (opt1) opt1.textContent = t("txTypeP2wpkh");
				if (opt2) opt2.textContent = t("txTypeP2pkh");
			}
			var rmBtns = inList.querySelectorAll(".tx-remove-btn");
			for (var r = 0; r < rmBtns.length; r++) rmBtns[r].textContent = t("txRemoveRow");
		}

		var outList = document.getElementById("txoutputslist");
		if (outList && outList.querySelectorAll) {
			var oSubLabels = outList.querySelectorAll("[data-tx-i18n]");
			for (var a = 0; a < oSubLabels.length; a++) {
				oSubLabels[a].textContent = t(oSubLabels[a].getAttribute("data-tx-i18n"));
			}
			var addrInputs = outList.querySelectorAll(".tx-out-addr");
			for (var b = 0; b < addrInputs.length; b++) {
				addrInputs[b].setAttribute("placeholder", t("txOutputAddressPlaceholder"));
			}
			var fillBtns = outList.querySelectorAll(".tx-fill-rem-btn");
			for (var c = 0; c < fillBtns.length; c++) fillBtns[c].textContent = t("txFillRemaining");
			var oRmBtns = outList.querySelectorAll(".tx-remove-btn");
			for (var d = 0; d < oRmBtns.length; d++) oRmBtns[d].textContent = t("txRemoveRow");
		}

		onWifChanged();
		updateSummary();
		if (lastSignedResult) {
			renderSignedResult(lastSignedResult);
		}
		updateBroadcastEnvNotice();
		updateBroadcastPreview();
		renderBroadcastResult();
		resetCopyButtons();
	}

	function escapeHtml(str) {
		return String(str)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;");
	}

	function init() {
		var txArea = document.getElementById("txarea");
		if (!txArea) return;

		var tabBrain = document.getElementById("tabbrainwallet");
		var tabTx = document.getElementById("tabtxsigner");
		if (tabBrain) tabBrain.addEventListener("click", function () { switchTab("brain"); });
		if (tabTx) tabTx.addEventListener("click", function () { switchTab("tx"); });

		var useForSignBtn = document.getElementById("brainuseforsign");
		if (useForSignBtn) {
			useForSignBtn.addEventListener("click", function () {
				switchTab("tx");
				loadFromBrainWallet(false);
			});
		}

		var loadWifBtn = document.getElementById("txloadbrainwif");
		if (loadWifBtn) {
			loadWifBtn.addEventListener("click", function () {
				loadFromBrainWallet(false);
			});
		}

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

		var unitBtc = document.getElementById("txunitbtc");
		var unitSat = document.getElementById("txunitsat");
		if (unitBtc) unitBtc.addEventListener("click", function () { setUnit("btc"); });
		if (unitSat) unitSat.addEventListener("click", function () { setUnit("sat"); });

		var addInBtn = document.getElementById("txaddinput");
		var inList = document.getElementById("txinputslist");
		if (inList) {
			inList.innerHTML = "";
			inList.appendChild(createInputRow());
		}
		if (addInBtn && inList) {
			addInBtn.addEventListener("click", function () {
				inList.appendChild(createInputRow());
				refreshRowIndices();
				syncInputScriptTypes();
				updateSummary();
			});
		}

		var addOutBtn = document.getElementById("txaddoutput");
		var addChangeBtn = document.getElementById("txaddchange");
		var outList = document.getElementById("txoutputslist");
		if (outList) {
			outList.innerHTML = "";
			outList.appendChild(createOutputRow());
		}
		if (addOutBtn && outList) {
			addOutBtn.addEventListener("click", function () {
				outList.appendChild(createOutputRow());
				refreshRowIndices();
				updateSummary();
			});
		}
		if (addChangeBtn) {
			addChangeBtn.addEventListener("click", addChangeOutput);
		}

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
					updateBroadcastPreview();
					if (bHex.scrollIntoView) {
						bHex.scrollIntoView({ behavior: "smooth", block: "center" });
					}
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

		var broadcastHex = document.getElementById("txbroadcasthex");
		if (broadcastHex) {
			broadcastHex.addEventListener("input", updateBroadcastPreview);
			broadcastHex.addEventListener("change", updateBroadcastPreview);
		}

		var broadcastBtn = document.getElementById("txbroadcastbtn");
		if (broadcastBtn) {
			broadcastBtn.addEventListener("click", handleBroadcast);
		}

		if (global.addEventListener) {
			global.addEventListener("online", updateBroadcastEnvNotice);
			global.addEventListener("offline", updateBroadcastEnvNotice);
		}

		if (global.I18n && typeof global.I18n.onChange === "function") {
			global.I18n.onChange(updateDynamicI18n);
		}

		refreshRowIndices();
		updateSummary();
		updateBroadcastEnvNotice();
	}

	global.TxUI = {
		switchTab: switchTab,
		loadFromBrainWallet: loadFromBrainWallet,
		setUnit: setUnit,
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
