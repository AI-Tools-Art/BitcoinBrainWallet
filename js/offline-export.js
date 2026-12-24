/**
 * 离线单文件版 (.html) 打包导出模块
 * 将页面引用的所有本地 CSS 与 JS（含 lib/ 全部依赖）内联为单个独立 HTML 文件，
 * 避免 Chrome「另存为单页 (.mhtml)」因沙箱限制导致脚本无法运行的问题。
 */
(function (global) {
	var DOWNLOAD_FILENAME = "BitcoinBrainWallet-offline.html";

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
		return text.replace(re, "<\\/$1");
	}

	function fetchText(url) {
		return global.fetch(url, { cache: "no-cache" }).then(function (response) {
			if (!response.ok) {
				throw new Error(t("exportFetchFailed") + " (" + response.status + "): " + url);
			}
			return response.text();
		});
	}

	function sanitizeClone(root) {
		root.setAttribute("data-standalone", "true");
		root.setAttribute("lang", "zh-CN");
		root.setAttribute("dir", "ltr");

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

		var passphraseInput = root.querySelector("#brainpassphrase");
		if (passphraseInput) {
			passphraseInput.value = "";
			passphraseInput.setAttribute("value", "");
			passphraseInput.setAttribute("type", "password");
		}

		var confirmInput = root.querySelector("#brainpassphraseconfirm");
		if (confirmInput) {
			confirmInput.value = "";
			confirmInput.setAttribute("value", "");
			confirmInput.classList.remove("hidden-row");
		}

		var confirmLabel = root.querySelector("#brainlabelconfirm");
		if (confirmLabel) {
			confirmLabel.classList.remove("hidden-row");
		}

		var confirmRow = root.querySelector("#brainconfirmrow");
		if (confirmRow) {
			confirmRow.classList.remove("is-hidden");
		}

		var showCheckbox = root.querySelector("#brainpassphraseshow");
		if (showCheckbox) {
			showCheckbox.checked = false;
			showCheckbox.removeAttribute("checked");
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
			"testnet",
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
				if (clearTextIds[i] === "testnet") {
					el.removeAttribute("style");
				}
				if (clearTextIds[i] === "protocolstatus") {
					el.className = "";
				}
				if (clearTextIds[i] === "brainsegwitnote") {
					el.className = "key-note";
				}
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

		var txClearHtmlIds = [
			"txderivedinfo",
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
				if (txClearHtmlIds[th] === "txderivedinfo" || txClearHtmlIds[th] === "txbroadcastpreview" || txClearHtmlIds[th] === "txbroadcastresult") {
					thEl.style.display = "none";
					thEl.setAttribute("style", "display: none;");
				}
			}
		}

		var txClearTextIds = [
			"txsafetywarn",
			"txerror",
			"txsignedtxid",
			"txsignedhex",
			"txsignedmeta",
			"txsignedqrmeta",
			"txbroadcastenv"
		];
		for (var tt = 0; tt < txClearTextIds.length; tt++) {
			var ttEl = root.querySelector("#" + txClearTextIds[tt]);
			if (ttEl) {
				ttEl.textContent = "";
				if (txClearTextIds[tt] === "txsafetywarn" || txClearTextIds[tt] === "txerror") {
					ttEl.style.display = "none";
					ttEl.setAttribute("style", "display: none;");
				}
			}
		}

		var downloadBtn = root.querySelector("#downloadoffline");
		if (downloadBtn && downloadBtn.parentNode) {
			downloadBtn.parentNode.removeChild(downloadBtn);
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
			if (scriptEl.getAttribute("data-offline-exclude") === "true") {
				scriptEl.parentNode.removeChild(scriptEl);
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
			return "<!DOCTYPE html>\n" + clone.outerHTML;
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
