/**
 * QRCode Canvas 渲染辅助模块
 * 源自 bitaddress.org (ninja.qrCode)，依赖 lib/qrcode.js
 */
(function (global) {
	var QRCodeHelper = {
		// 根据文本长度选择满足容错等级 H 的最小二维码版本
		getTypeNumber: function (text) {
			var lengthCalculation = text.length * 8 + 12;
			if (lengthCalculation < 72) { return 1; }
			else if (lengthCalculation < 128) { return 2; }
			else if (lengthCalculation < 208) { return 3; }
			else if (lengthCalculation < 288) { return 4; }
			else if (lengthCalculation < 368) { return 5; }
			else if (lengthCalculation < 480) { return 6; }
			else if (lengthCalculation < 528) { return 7; }
			else if (lengthCalculation < 688) { return 8; }
			else if (lengthCalculation < 800) { return 9; }
			else if (lengthCalculation < 976) { return 10; }
			return null;
		},

		createCanvas: function (text, sizeMultiplier) {
			sizeMultiplier = (sizeMultiplier === undefined) ? 2 : sizeMultiplier;
			var typeNumber = QRCodeHelper.getTypeNumber(text);
			var qrcode = new QRCode(typeNumber, QRCode.ErrorCorrectLevel.H);
			qrcode.addData(text);
			qrcode.make();

			var moduleCount = qrcode.getModuleCount();
			var width = moduleCount * sizeMultiplier;
			var height = moduleCount * sizeMultiplier;

			var canvas = document.createElement("canvas");
			var scale = 10.0;
			canvas.width = width * scale;
			canvas.height = height * scale;
			canvas.style.width = width + "px";
			canvas.style.height = height + "px";

			var ctx = canvas.getContext("2d");
			ctx.scale(scale, scale);

			var tileW = width / moduleCount;
			var tileH = height / moduleCount;

			for (var row = 0; row < moduleCount; row++) {
				for (var col = 0; col < moduleCount; col++) {
					ctx.fillStyle = qrcode.isDark(row, col) ? "#000000" : "#ffffff";
					ctx.fillRect(col * tileW, row * tileH, tileW, tileH);
				}
			}
			return canvas;
		},

		// 批量渲染二维码：{ elementId: text }
		showQrCode: function (keyValuePair, sizeMultiplier) {
			for (var id in keyValuePair) {
				if (!Object.prototype.hasOwnProperty.call(keyValuePair, id)) continue;
				var container = document.getElementById(id);
				if (!container) continue;
				try {
					container.innerHTML = "";
					container.appendChild(QRCodeHelper.createCanvas(keyValuePair[id], sizeMultiplier));
				} catch (e) {
					// 忽略异常
				}
			}
		}
	};

	global.QRCodeHelper = QRCodeHelper;
})(window);
