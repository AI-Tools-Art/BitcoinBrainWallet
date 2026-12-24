/**
 * 多语言国际化模块（i18n）
 * 默认简体中文，支持联合国官方语言切换（中文、English、Français、Русский、Español、العربية）
 */
(function (global) {
	var DEFAULT_LANG = "zh";

	var LANGUAGES = {
		zh: {
			code: "zh",
			htmlLang: "zh-CN",
			dir: "ltr",
			nativeName: "中文",
			strings: {
				pageTitle: "比特币脑钱包 - BitcoinBrainWallet",
				tagline: "开源 JavaScript 比特币脑钱包工具",
				panelTitle: "脑钱包",
				downloadOffline: "下载离线单文件版 (.html)",
				exporting: "正在打包离线版...",
				passphrase: "口令",
				showPassphrase: "显示口令？",
				print: "打印",
				confirmPassphrase: "口令确认",
				algorithm: "算法：SHA256(口令)",
				compressedAddress: "压缩地址？",
				generateWallet: "生成脑钱包",
				addressLegacy: "比特币地址 (P2PKH / Legacy)",
				addressSegwit: "隔离见证地址 (P2WPKH / Native SegWit)",
				privateKeyWif: "私钥(WIF格式)",
				footerLibs: "第三方 JavaScript 库的版权及开源协议信息均保留在 lib/ 目录源代码中。",
				footerWarranty: "不提供任何担保 (No warranty)。",
				passphraseTooShort: "这个密码太短了 \n\n",
				passphraseWarning: "警告：选择一个足够强大的口令非常重要，它可以避免你的私钥被暴力破解。 此外，UTF-8编码有效。请注意区分全角/半角",
				passphraseDoesNotMatch: "两次输入的口令不一致",
				testnetActivated: "测试网模式已激活 (TESTNET)",
				segwitNoteCompressed: "基于压缩公钥生成（BIP173 Bech32），可直接配合下方压缩私钥 (WIF) 导入现代钱包。",
				segwitNoteUncompressed: "提示：P2WPKH 地址按协议固定由压缩公钥生成；若计划使用该地址收款并导入其他钱包，建议勾选上方「压缩地址？」获取对应的压缩私钥 (WIF)。",
				statusLocal: "✔ 当前正在本地文件模式运行（推荐离线使用以保障私钥安全）",
				statusOnline: "⚠ 当前通过网络协议运行，建议将本工具保存到本地后断网离线打开",
				exportFileProtocolAlert:
					"当前处于本地 file:// 文件模式，浏览器安全策略会阻止读取同级脚本文件进行打包。\n\n" +
					"• 如需下载单文件离线版 (.html)，请通过 GitHub Pages（或本地 HTTP 服务）打开本页面后点击此按钮。\n" +
					"• 当前本地目录中的 index.html 本身已可直接断网离线使用。",
				exportFailedPrefix: "打包离线单文件失败：",
				exportFetchFailed: "加载资源失败"
			}
		},
		en: {
			code: "en",
			htmlLang: "en",
			dir: "ltr",
			nativeName: "English",
			strings: {
				pageTitle: "Bitcoin Brain Wallet - BitcoinBrainWallet",
				tagline: "Open Source JavaScript Bitcoin Brain Wallet Tool",
				panelTitle: "Brain Wallet",
				downloadOffline: "Download Offline Single-File (.html)",
				exporting: "Packaging offline file...",
				passphrase: "Passphrase",
				showPassphrase: "Show?",
				print: "Print",
				confirmPassphrase: "Confirm",
				algorithm: "Algorithm: SHA256(Passphrase)",
				compressedAddress: "Compressed Address?",
				generateWallet: "Generate Wallet",
				addressLegacy: "Bitcoin Address (P2PKH / Legacy)",
				addressSegwit: "SegWit Address (P2WPKH / Native SegWit)",
				privateKeyWif: "Private Key (WIF)",
				footerLibs: "Copyright notices and open-source licenses of third-party JavaScript libraries are preserved in the lib/ directory.",
				footerWarranty: "Provided AS IS with no warranty.",
				passphraseTooShort: "Passphrase is too short.\n\n",
				passphraseWarning: "Warning: Choosing a strong passphrase is essential to prevent your private key from being brute-forced. UTF-8 encoding is supported; pay attention to exact characters and spacing.",
				passphraseDoesNotMatch: "Passphrases do not match.",
				testnetActivated: "TESTNET MODE ACTIVATED",
				segwitNoteCompressed: "Derived from the compressed public key (BIP173 Bech32). Compatible directly with the compressed WIF private key below in modern wallets.",
				segwitNoteUncompressed: "Note: P2WPKH addresses always use the compressed public key by protocol. If you plan to receive funds here and import into another wallet, keep \"Compressed Address?\" checked to get the matching compressed WIF private key.",
				statusLocal: "✔ Running locally via file:// (recommended for offline private key security)",
				statusOnline: "⚠ Running over a network protocol. Save this tool locally and open it offline on an air-gapped device.",
				exportFileProtocolAlert:
					"Currently running in local file:// mode. Browser security policies block fetching sibling scripts for bundling.\n\n" +
					"• To download the standalone offline file (.html), open this page via GitHub Pages (or a local HTTP server) and click this button.\n" +
					"• Your local index.html can already be used directly offline.",
				exportFailedPrefix: "Failed to package offline file: ",
				exportFetchFailed: "Failed to load resource"
			}
		},
		fr: {
			code: "fr",
			htmlLang: "fr",
			dir: "ltr",
			nativeName: "Français",
			strings: {
				pageTitle: "Portefeuille Cérébral Bitcoin - BitcoinBrainWallet",
				tagline: "Outil Open Source JavaScript de Portefeuille Cérébral Bitcoin",
				panelTitle: "Portefeuille Cérébral",
				downloadOffline: "Télécharger version hors ligne (.html)",
				exporting: "Empaquetage hors ligne...",
				passphrase: "Phrase secrète",
				showPassphrase: "Afficher ?",
				print: "Imprimer",
				confirmPassphrase: "Confirmation",
				algorithm: "Algorithme : SHA256(Phrase secrète)",
				compressedAddress: "Adresse compressée ?",
				generateWallet: "Générer le portefeuille",
				addressLegacy: "Adresse Bitcoin (P2PKH / Legacy)",
				addressSegwit: "Adresse SegWit (P2WPKH / Native SegWit)",
				privateKeyWif: "Clé privée (format WIF)",
				footerLibs: "Les droits d'auteur et licences open source des bibliothèques JavaScript tierces sont conservés dans le répertoire lib/.",
				footerWarranty: "Fourni tel quel sans aucune garantie (No warranty).",
				passphraseTooShort: "La phrase secrète est trop courte.\n\n",
				passphraseWarning: "Avertissement : Il est essentiel de choisir une phrase secrète très robuste pour éviter toute attaque par force brute. L'encodage UTF-8 est pris en charge ; vérifiez exactement les caractères et espaces.",
				passphraseDoesNotMatch: "Les deux phrases secrètes ne correspondent pas.",
				testnetActivated: "MODE TESTNET ACTIVÉ",
				segwitNoteCompressed: "Générée à partir de la clé publique compressée (BIP173 Bech32), directement compatible avec la clé privée WIF compressée ci-dessous.",
				segwitNoteUncompressed: "Remarque : L'adresse P2WPKH utilise toujours la clé publique compressée selon le protocole. Pour l'importer dans un portefeuille moderne, cochez « Adresse compressée ? » afin d'obtenir la clé privée WIF compressée correspondante.",
				statusLocal: "✔ Exécution en mode fichier local file:// (recommandé hors ligne pour la sécurité de vos clés)",
				statusOnline: "⚠ Exécution via un protocole réseau. Enregistrez cet outil localement et ouvrez-le hors ligne.",
				exportFileProtocolAlert:
					"Exécution actuelle en mode fichier local file://. Les règles de sécurité du navigateur bloquent le chargement des scripts locaux pour l'empaquetage.\n\n" +
					"• Pour télécharger le fichier autonome hors ligne (.html), ouvrez cette page via GitHub Pages (ou un serveur HTTP local).\n" +
					"• Votre fichier index.html local fonctionne déjà hors ligne.",
				exportFailedPrefix: "Échec de la création du fichier hors ligne : ",
				exportFetchFailed: "Échec du chargement de la ressource"
			}
		},
		ru: {
			code: "ru",
			htmlLang: "ru",
			dir: "ltr",
			nativeName: "Русский",
			strings: {
				pageTitle: "Биткоин-мозговой кошелёк - BitcoinBrainWallet",
				tagline: "Инструмент биткоин-мозгового кошелька с открытым исходным кодом на JavaScript",
				panelTitle: "Мозговой кошелёк",
				downloadOffline: "Скачать офлайн-версию (.html)",
				exporting: "Сборка офлайн-файла...",
				passphrase: "Парольная фраза",
				showPassphrase: "Показать?",
				print: "Печать",
				confirmPassphrase: "Подтверждение",
				algorithm: "Алгоритм: SHA256(Парольная фраза)",
				compressedAddress: "Сжатый адрес?",
				generateWallet: "Создать кошелёк",
				addressLegacy: "Биткоин-адрес (P2PKH / Legacy)",
				addressSegwit: "SegWit-адрес (P2WPKH / Native SegWit)",
				privateKeyWif: "Приватный ключ (формат WIF)",
				footerLibs: "Уведомления об авторских правах и лицензии сторонних JavaScript-библиотек сохранены в каталоге lib/.",
				footerWarranty: "Предоставляется «как есть» без каких-либо гарантий (No warranty).",
				passphraseTooShort: "Парольная фраза слишком короткая.\n\n",
				passphraseWarning: "Внимание: крайне важно выбрать надёжную парольную фразу, чтобы защитить приватный ключ от подбора перебором. Поддерживается кодировка UTF-8; следите за точностью символов и пробелов.",
				passphraseDoesNotMatch: "Введённые парольные фразы не совпадают.",
				testnetActivated: "РЕЖИМ TESTNET АКТИВИРОВАН",
				segwitNoteCompressed: "Создан на основе сжатого публичного ключа (BIP173 Bech32) и напрямую совместим со сжатым WIF-ключом ниже в современных кошельках.",
				segwitNoteUncompressed: "Примечание: адрес P2WPKH по протоколу всегда использует сжатый публичный ключ. Чтобы импортировать его в современный кошелёк, отметьте «Сжатый адрес?» для получения соответствующего сжатого WIF-ключа.",
				statusLocal: "✔ Запущено локально через file:// (рекомендуется для офлайн-безопасности приватного ключа)",
				statusOnline: "⚠ Запущено по сетевому протоколу. Сохраните инструмент локально и откройте его без подключения к сети.",
				exportFileProtocolAlert:
					"Текущий режим — локальный file://. Политика безопасности браузера блокирует чтение локальных скриптов для упаковки.\n\n" +
					"• Чтобы скачать единый офлайн-файл (.html), откройте страницу через GitHub Pages (или локальный HTTP-сервер).\n" +
					"• Локальный файл index.html уже можно использовать полностью офлайн.",
				exportFailedPrefix: "Ошибка сборки офлайн-файла: ",
				exportFetchFailed: "Не удалось загрузить ресурс"
			}
		},
		es: {
			code: "es",
			htmlLang: "es",
			dir: "ltr",
			nativeName: "Español",
			strings: {
				pageTitle: "Billetera Mental Bitcoin - BitcoinBrainWallet",
				tagline: "Herramienta Open Source en JavaScript de Billetera Mental Bitcoin",
				panelTitle: "Billetera Mental",
				downloadOffline: "Descargar versión sin conexión (.html)",
				exporting: "Empaquetando archivo sin conexión...",
				passphrase: "Frase de paso",
				showPassphrase: "¿Mostrar?",
				print: "Imprimir",
				confirmPassphrase: "Confirmar",
				algorithm: "Algoritmo: SHA256(Frase de paso)",
				compressedAddress: "¿Dirección comprimida?",
				generateWallet: "Generar billetera",
				addressLegacy: "Dirección Bitcoin (P2PKH / Legacy)",
				addressSegwit: "Dirección SegWit (P2WPKH / Native SegWit)",
				privateKeyWif: "Clave privada (formato WIF)",
				footerLibs: "Los avisos de derechos de autor y licencias de las bibliotecas JavaScript de terceros se conservan en el directorio lib/.",
				footerWarranty: "Se proporciona tal cual sin garantía alguna (No warranty).",
				passphraseTooShort: "La frase de paso es demasiado corta.\n\n",
				passphraseWarning: "Advertencia: Es fundamental elegir una frase de paso muy segura para evitar que tu clave privada sea vulnerada por fuerza bruta. Admite codificación UTF-8; presta atención a los caracteres exactos y espacios.",
				passphraseDoesNotMatch: "Las frases de paso no coinciden.",
				testnetActivated: "MODO TESTNET ACTIVADO",
				segwitNoteCompressed: "Generada a partir de la clave pública comprimida (BIP173 Bech32), compatible directamente con la clave privada WIF comprimida de abajo.",
				segwitNoteUncompressed: "Nota: Las direcciones P2WPKH siempre usan la clave pública comprimida por protocolo. Si planeas usarla e importarla en otra billetera, marca «¿Dirección comprimida?» para obtener la clave privada WIF comprimida correspondiente.",
				statusLocal: "✔ Ejecutándose en modo archivo local file:// (recomendado sin conexión para proteger tu clave privada)",
				statusOnline: "⚠ Ejecutándose mediante un protocolo de red. Guarda esta herramienta localmente y ábrela sin conexión.",
				exportFileProtocolAlert:
					"Actualmente en modo archivo local file://. La política de seguridad del navegador impide leer scripts locales para empaquetar.\n\n" +
					"• Para descargar el archivo autónomo sin conexión (.html), abre esta página desde GitHub Pages (o un servidor HTTP local).\n" +
					"• Tu archivo index.html local ya puede utilizarse directamente sin conexión.",
				exportFailedPrefix: "Error al empaquetar el archivo sin conexión: ",
				exportFetchFailed: "Error al cargar el recurso"
			}
		},
		ar: {
			code: "ar",
			htmlLang: "ar",
			dir: "rtl",
			nativeName: "العربية",
			strings: {
				pageTitle: "محفظة بيتكوين الذهنية - BitcoinBrainWallet",
				tagline: "أداة مفتوحة المصدر بلغة JavaScript لإنشاء محفظة بيتكوين ذهنية",
				panelTitle: "المحفظة الذهنية",
				downloadOffline: "تنزيل النسخة المستقلة دون اتصال (.html)",
				exporting: "جارٍ تجهيز الملف المستقل...",
				passphrase: "عبارة المرور",
				showPassphrase: "إظهار؟",
				print: "طباعة",
				confirmPassphrase: "تأكيد العبارة",
				algorithm: "الخوارزمية: SHA256(عبارة المرور)",
				compressedAddress: "عنوان مضغوط؟",
				generateWallet: "توليد المحفظة",
				addressLegacy: "عنوان بيتكوين (P2PKH / Legacy)",
				addressSegwit: "عنوان SegWit (P2WPKH / Native SegWit)",
				privateKeyWif: "المفتاح الخاص (تنسيق WIF)",
				footerLibs: "يتم الاحتفاظ بحقوق النشر وتراخيص المصادر المفتوحة لمكتبات JavaScript الخارجية في مجلد lib/.",
				footerWarranty: "يُقدَّم كما هو دون أي ضمان (No warranty).",
				passphraseTooShort: "عبارة المرور قصيرة جداً.\n\n",
				passphraseWarning: "تحذير: من الضروري اختيار عبارة مرور قوية جداً لحماية مفتاحك الخاص من هجمات التخمين. يتم دعم ترميز UTF-8؛ يرجى الانتباه لدقة الأحرف والمسافات.",
				passphraseDoesNotMatch: "عبارتا المرور غير متطابقتين.",
				testnetActivated: "تم تفعيل وضع الشبكة التجريبية (TESTNET)",
				segwitNoteCompressed: "مُنشأ من المفتاح العام المضغوط (BIP173 Bech32)، ومتوافق مباشرةً مع المفتاح الخاص المضغوط (WIF) أدناه في المحافظ الحديثة.",
				segwitNoteUncompressed: "ملاحظة: يستخدم عنوان P2WPKH دائماً المفتاح العام المضغوط وفقاً للبروتوكول. إذا كنت تخطط لاستلام الأموال عليه واستيراده إلى محفظة أخرى، يُنصح بتحديد «عنوان مضغوط؟» أعلاه للحصول على المفتاح الخاص المضغوط (WIF) المطابق.",
				statusLocal: "✔ يعمل حالياً في وضع الملف المحلي file:// (موصى به دون اتصال لضمان أمان المفتاح الخاص)",
				statusOnline: "⚠ يعمل حالياً عبر بروتوكول شبكة. يُنصح بحفظ هذه الأداة محلياً وفتحها على جهاز غير متصل بالإنترنت.",
				exportFileProtocolAlert:
					"يعمل حالياً في وضع الملف المحلي file://، وتمنع سياسة أمان المتصفح قراءة ملفات السكربت المجاورة لحزمها.\n\n" +
					"• لتنزيل ملف واحد مستقل للعمل دون اتصال (.html)، افتح هذه الصفحة عبر GitHub Pages (أو خادم HTTP محلي) واضغط على هذا الزر.\n" +
					"• ملف index.html المحلي لديك يعمل بالفعل مباشرةً دون اتصال بالإنترنت.",
				exportFailedPrefix: "فشل إنشاء الملف المستقل دون اتصال: ",
				exportFetchFailed: "فشل تحميل المورد"
			}
		}
	};

	var currentLang = DEFAULT_LANG;
	var listeners = [];

	function normalizeLang(lang) {
		if (!lang) return DEFAULT_LANG;
		var key = String(lang).toLowerCase().split("-")[0];
		return LANGUAGES[key] ? key : DEFAULT_LANG;
	}

	function getQueryLang() {
		if (!global.location || !global.location.search) return null;
		var query = global.location.search.substring(1);
		var re = /([^&=]+)=([^&]*)/g;
		var m;
		while ((m = re.exec(query)) !== null) {
			if (decodeURIComponent(m[1]) === "lang") {
				return decodeURIComponent(m[2]);
			}
		}
		return null;
	}

	function updateSwitcherUI(langCode) {
		if (!document.querySelectorAll) return;
		var buttons = document.querySelectorAll(".lang-btn[data-lang]");
		for (var i = 0; i < buttons.length; i++) {
			var btn = buttons[i];
			var active = btn.getAttribute("data-lang") === langCode;
			if (active) {
				btn.classList.add("active");
				btn.setAttribute("aria-pressed", "true");
			} else {
				btn.classList.remove("active");
				btn.setAttribute("aria-pressed", "false");
			}
		}
	}

	function applyTranslations() {
		var lang = LANGUAGES[currentLang];
		if (document.documentElement && document.documentElement.setAttribute) {
			document.documentElement.setAttribute("lang", lang.htmlLang);
			document.documentElement.setAttribute("dir", lang.dir);
		}
		document.title = lang.strings.pageTitle;

		if (document.querySelectorAll) {
			var nodes = document.querySelectorAll("[data-i18n]");
			for (var i = 0; i < nodes.length; i++) {
				var el = nodes[i];
				var key = el.getAttribute("data-i18n");
				if (Object.prototype.hasOwnProperty.call(lang.strings, key)) {
					if (el.id === "downloadoffline" && el.disabled) {
						continue;
					}
					el.textContent = lang.strings[key];
				}
			}
		}

		updateSwitcherUI(currentLang);
	}

	var I18n = {
		defaultLang: DEFAULT_LANG,
		languages: LANGUAGES,

		getLang: function () {
			return currentLang;
		},

		t: function (key) {
			var pack = LANGUAGES[currentLang] || LANGUAGES[DEFAULT_LANG];
			if (Object.prototype.hasOwnProperty.call(pack.strings, key)) {
				return pack.strings[key];
			}
			return LANGUAGES[DEFAULT_LANG].strings[key] || key;
		},

		setLang: function (langCode) {
			var next = normalizeLang(langCode);
			currentLang = next;
			applyTranslations();
			for (var i = 0; i < listeners.length; i++) {
				listeners[i](currentLang);
			}
		},

		onChange: function (callback) {
			if (typeof callback === "function") {
				listeners.push(callback);
			}
		},

		init: function () {
			if (document.querySelectorAll) {
				var buttons = document.querySelectorAll(".lang-btn[data-lang]");
				for (var i = 0; i < buttons.length; i++) {
					(function (btn) {
						btn.addEventListener("click", function () {
							I18n.setLang(btn.getAttribute("data-lang"));
						});
					})(buttons[i]);
				}
			}

			var queryLang = getQueryLang();
			I18n.setLang(queryLang || DEFAULT_LANG);
		}
	};

	global.I18n = I18n;

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", I18n.init);
	} else {
		I18n.init();
	}
})(window);
