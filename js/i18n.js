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
				langLabel: "语言",
				tagline: "开源 JavaScript 比特币脑钱包工具",
				panelTitle: "脑钱包",
				downloadOffline: "下载离线单文件版 (.html)",
				exporting: "正在打包离线版...",
				passphrase: "口令",
				passphrasePlaceholder: "请输入至少 15 个字符的高随机性口令（支持中英文、数字与符号）",
				showPassphrase: "显示口令？",
				print: "打印",
				confirmPassphrase: "口令确认",
				confirmPlaceholder: "请再次输入相同口令以防拼写错误",
				algorithm: "算法：SHA256(口令)",
				compressedAddress: "压缩地址？",
				generateWallet: "生成脑钱包",
				resultsTitle: "生成结果",
				badgePublic: "公开 · 可收款",
				badgePrivate: "绝密 · 切勿泄露",
				copyBtn: "复制",
				copiedBtn: "已复制",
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
				segwitNoteUncompressed: "未生成：只有压缩地址格式支持隔离见证地址（P2WPKH / bc1q）。如需生成隔离见证地址，请勾选上方「压缩地址？」。",
				compressedSegwitHint: "提示：只有压缩地址格式支持隔离见证地址（P2WPKH / bc1q）",
				statusLocal: "✔ 当前正在本地文件模式运行（推荐离线使用以保障私钥安全）",
				statusOnline: "⚠ 当前通过网络协议运行，建议将本工具保存到本地后断网离线打开",
				exportFileProtocolAlert:
					"当前处于本地 file:// 文件模式，浏览器安全策略会阻止读取同级脚本文件进行打包。\n\n" +
					"• 如需下载单文件离线版 (.html)，请通过 GitHub Pages（或本地 HTTP 服务）打开本页面后点击此按钮。\n" +
					"• 当前本地目录中的 index.html 本身已可直接断网离线使用。",
				exportFailedPrefix: "打包离线单文件失败：",
				exportFetchFailed: "加载资源失败",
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
			}
		},
		en: {
			code: "en",
			htmlLang: "en",
			dir: "ltr",
			nativeName: "English",
			strings: {
				pageTitle: "Bitcoin Brain Wallet - BitcoinBrainWallet",
				langLabel: "Language",
				tagline: "Open Source JavaScript Bitcoin Brain Wallet Tool",
				panelTitle: "Brain Wallet",
				downloadOffline: "Download Offline Single-File (.html)",
				exporting: "Packaging offline file...",
				passphrase: "Passphrase",
				passphrasePlaceholder: "Enter a strong passphrase (at least 15 random characters, UTF-8 supported)",
				showPassphrase: "Show?",
				print: "Print",
				confirmPassphrase: "Confirm",
				confirmPlaceholder: "Re-enter the exact same passphrase to prevent typos",
				algorithm: "Algorithm: SHA256(Passphrase)",
				compressedAddress: "Compressed Address?",
				generateWallet: "Generate Wallet",
				resultsTitle: "Generated Wallet",
				badgePublic: "Public · Share to Receive",
				badgePrivate: "Secret · Never Share",
				copyBtn: "Copy",
				copiedBtn: "Copied",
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
				segwitNoteUncompressed: "Not generated: Only the compressed address format supports SegWit (P2WPKH / bc1q) addresses. Check \"Compressed Address?\" above to generate a SegWit address.",
				compressedSegwitHint: "Note: Only compressed address format supports SegWit (P2WPKH / bc1q) addresses",
				statusLocal: "✔ Running locally via file:// (recommended for offline private key security)",
				statusOnline: "⚠ Running over a network protocol. Save this tool locally and open it offline on an air-gapped device.",
				exportFileProtocolAlert:
					"Currently running in local file:// mode. Browser security policies block fetching sibling scripts for bundling.\n\n" +
					"• To download the standalone offline file (.html), open this page via GitHub Pages (or a local HTTP server) and click this button.\n" +
					"• Your local index.html can already be used directly offline.",
				exportFailedPrefix: "Failed to package offline file: ",
				exportFetchFailed: "Failed to load resource",
				entropyTitle: "Live Passphrase Entropy",
				entropyLevelEmpty: "Waiting",
				entropyLevelCritical: "Critical · Instant Crack",
				entropyLevelWeak: "Weak · Unsafe",
				entropyLevelFair: "Fair · Still Risky",
				entropyLevelGood: "Good · Strengthen More",
				entropyLevelStrong: "Strong · Secure",
				entropyLevelMax: "Ultra Strong · Near/At Ceiling",
				entropyScale128: "128 (Benchmark)",
				entropyScaleMax: "256 bit (Key Max 2²⁵⁶)",
				entropyStatLen: "Length {chars} chars ({bytes} B)",
				entropyStatUnique: "Unique {unique}",
				entropyStatPool: "Pool ≈{pool}",
				entropyStatPenalty: "Pattern penalty -{penalty} bit",
				entropyStatCapped: "Raw ≈{raw} bit → 256 key cap",
				entropyHintEmpty: "Calculated live from the first passphrase above, with the 256-bit (2²⁵⁶) Bitcoin private key ceiling as denominator.",
				entropyHintTooShort: "Below the {min}-character minimum ({need} more needed). Keep adding random characters.",
				entropyHintCommon: "Common weak phrase or notorious brain wallet pattern detected! Automated bots sweep these in seconds — use a truly random combination.",
				entropyHintPatterns: "Repeated characters or sequential patterns detected; effective entropy has been conservatively discounted.",
				entropyHintLow: "Aim for at least 128 bits by adding random length and mixing uppercase, lowercase, digits, symbols, or Unicode characters.",
				entropyHintStrong: "Meets the 128-bit+ security benchmark (ensure this is not a public quote, poem, or common sentence).",
				entropyHintMax: "Reached the 256-bit (2²⁵⁶) SHA-256 private key theoretical ceiling (ensure your passphrase is truly random and unique)."
			}
		},
		fr: {
			code: "fr",
			htmlLang: "fr",
			dir: "ltr",
			nativeName: "Français",
			strings: {
				pageTitle: "Portefeuille Cérébral Bitcoin - BitcoinBrainWallet",
				langLabel: "Langue",
				tagline: "Outil Open Source JavaScript de Portefeuille Cérébral Bitcoin",
				panelTitle: "Portefeuille Cérébral",
				downloadOffline: "Télécharger version hors ligne (.html)",
				exporting: "Empaquetage hors ligne...",
				passphrase: "Phrase secrète",
				passphrasePlaceholder: "Saisissez une phrase secrète robuste (au moins 15 caractères aléatoires, UTF-8)",
				showPassphrase: "Afficher ?",
				print: "Imprimer",
				confirmPassphrase: "Confirmation",
				confirmPlaceholder: "Saisissez à nouveau la même phrase secrète pour éviter toute erreur",
				algorithm: "Algorithme : SHA256(Phrase secrète)",
				compressedAddress: "Adresse compressée ?",
				generateWallet: "Générer le portefeuille",
				resultsTitle: "Portefeuille généré",
				badgePublic: "Public · Pour recevoir",
				badgePrivate: "Secret · Ne jamais partager",
				copyBtn: "Copier",
				copiedBtn: "Copié",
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
				segwitNoteUncompressed: "Non générée : seul le format d'adresse compressée prend en charge les adresses SegWit (P2WPKH / bc1q). Cochez « Adresse compressée ? » ci-dessus pour générer une adresse SegWit.",
				compressedSegwitHint: "Remarque : seul le format d'adresse compressée prend en charge les adresses SegWit (P2WPKH / bc1q)",
				statusLocal: "✔ Exécution en mode fichier local file:// (recommandé hors ligne pour la sécurité de vos clés)",
				statusOnline: "⚠ Exécution via un protocole réseau. Enregistrez cet outil localement et ouvrez-le hors ligne.",
				exportFileProtocolAlert:
					"Exécution actuelle en mode fichier local file://. Les règles de sécurité du navigateur bloquent le chargement des scripts locaux pour l'empaquetage.\n\n" +
					"• Pour télécharger le fichier autonome hors ligne (.html), ouvrez cette page via GitHub Pages (ou un serveur HTTP local).\n" +
					"• Votre fichier index.html local fonctionne déjà hors ligne.",
				exportFailedPrefix: "Échec de la création du fichier hors ligne : ",
				exportFetchFailed: "Échec du chargement de la ressource",
				entropyTitle: "Entropie en temps réel",
				entropyLevelEmpty: "En attente",
				entropyLevelCritical: "Critique · Cassable instantanément",
				entropyLevelWeak: "Faible · Dangereux",
				entropyLevelFair: "Moyen · Risqué",
				entropyLevelGood: "Bon · À renforcer",
				entropyLevelStrong: "Fort · Sécurisé",
				entropyLevelMax: "Très fort · Plafond de clé",
				entropyScale128: "128 (Référence)",
				entropyScaleMax: "256 bit (Max clé 2²⁵⁶)",
				entropyStatLen: "Longueur {chars} car. ({bytes} o)",
				entropyStatUnique: "Uniques {unique}",
				entropyStatPool: "Jeu ≈{pool}",
				entropyStatPenalty: "Pénalité motif -{penalty} bit",
				entropyStatCapped: "Brut ≈{raw} bit → plafond 256",
				entropyHintEmpty: "Calculée en temps réel sur la première phrase secrète, rapportée au plafond de 256 bits (2²⁵⁶) d'une clé privée Bitcoin.",
				entropyHintTooShort: "Inférieur au minimum de {min} caractères (il en manque {need}). Continuez à ajouter des caractères aléatoires.",
				entropyHintCommon: "Phrase faible ou motif de portefeuille cérébral connu détecté ! Remplacez par une combinaison totalement aléatoire.",
				entropyHintPatterns: "Répétitions ou suites détectées ; l'entropie effective a été réduite par prudence. Variez davantage les caractères.",
				entropyHintLow: "Visez au moins 128 bits en allongeant la phrase et en mélangeant majuscules, minuscules, chiffres, symboles ou Unicode.",
				entropyHintStrong: "Seuil de sécurité ≥ 128 bits atteint (assurez-vous qu'il ne s'agit pas d'une citation publique ou phrase courante).",
				entropyHintMax: "Plafond théorique SHA-256 de 256 bits (2²⁵⁶) atteint (assurez-vous que la phrase soit réellement aléatoire)."
			}
		},
		ru: {
			code: "ru",
			htmlLang: "ru",
			dir: "ltr",
			nativeName: "Русский",
			strings: {
				pageTitle: "Биткоин-мозговой кошелёк - BitcoinBrainWallet",
				langLabel: "Язык",
				tagline: "Инструмент биткоин-мозгового кошелька с открытым исходным кодом на JavaScript",
				panelTitle: "Мозговой кошелёк",
				downloadOffline: "Скачать офлайн-версию (.html)",
				exporting: "Сборка офлайн-файла...",
				passphrase: "Парольная фраза",
				passphrasePlaceholder: "Введите надёжную фразу (не менее 15 случайных символов, UTF-8)",
				showPassphrase: "Показать?",
				print: "Печать",
				confirmPassphrase: "Подтверждение",
				confirmPlaceholder: "Введите ту же фразу повторно для проверки",
				algorithm: "Алгоритм: SHA256(Парольная фраза)",
				compressedAddress: "Сжатый адрес?",
				generateWallet: "Создать кошелёк",
				resultsTitle: "Результат генерации",
				badgePublic: "Публичный · Для получения",
				badgePrivate: "Секретно · Не передавать",
				copyBtn: "Копировать",
				copiedBtn: "Скопировано",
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
				segwitNoteUncompressed: "Не создан: только сжатый формат адреса поддерживает адреса SegWit (P2WPKH / bc1q). Отметьте «Сжатый адрес?» выше, чтобы сгенерировать SegWit-адрес.",
				compressedSegwitHint: "Примечание: только сжатый формат адреса поддерживает SegWit (P2WPKH / bc1q)",
				statusLocal: "✔ Запущено локально через file:// (рекомендуется для офлайн-безопасности приватного ключа)",
				statusOnline: "⚠ Запущено по сетевому протоколу. Сохраните инструмент локально и откройте его без подключения к сети.",
				exportFileProtocolAlert:
					"Текущий режим — локальный file://. Политика безопасности браузера блокирует чтение локальных скриптов для упаковки.\n\n" +
					"• Чтобы скачать единый офлайн-файл (.html), откройте страницу через GitHub Pages (или локальный HTTP-сервер).\n" +
					"• Локальный файл index.html уже можно использовать полностью офлайн.",
				exportFailedPrefix: "Ошибка сборки офлайн-файла: ",
				exportFetchFailed: "Не удалось загрузить ресурс",
				entropyTitle: "Энтропия фразы в реальном времени",
				entropyLevelEmpty: "Ожидание",
				entropyLevelCritical: "Критически слабая",
				entropyLevelWeak: "Слабая · Опасно",
				entropyLevelFair: "Средняя · Есть риск",
				entropyLevelGood: "Хорошая · Лучше усилить",
				entropyLevelStrong: "Сильная · Надёжно",
				entropyLevelMax: "Максимум · Предел ключа",
				entropyScale128: "128 (Стандарт)",
				entropyScaleMax: "256 бит (Предел 2²⁵⁶)",
				entropyStatLen: "Длина {chars} симв. ({bytes} Б)",
				entropyStatUnique: "Уник. {unique}",
				entropyStatPool: "Алфавит ≈{pool}",
				entropyStatPenalty: "Штраф шаблонов -{penalty} бит",
				entropyStatCapped: "Исходная ≈{raw} бит → лимит 256",
				entropyHintEmpty: "Рассчитывается в реальном времени по первому полю фразы; знаменатель — максимум приватного ключа 256 бит (2²⁵⁶).",
				entropyHintTooShort: "Короче минимума в {min} символов (нужно ещё {need}). Добавьте случайных символов.",
				entropyHintCommon: "Обнаружена известная слабая фраза! Автоматические боты подбирают такие ключи мгновенно — придумайте случайную комбинацию.",
				entropyHintPatterns: "Обнаружены повторы или последовательности; эффективная энтропия снижена. Разнообразьте символы.",
				entropyHintLow: "Рекомендуется набрать не менее 128 бит: увеличьте длину и комбинируйте регистр, цифры, символы или Unicode.",
				entropyHintStrong: "Достигнут высокий уровень защиты 128+ бит (убедитесь, что это не известная цитата или стихотворение).",
				entropyHintMax: "Достигнут теоретический предел ключа SHA-256 в 256 бит (2²⁵⁶) (убедитесь в истинной случайности фразы)."
			}
		},
		es: {
			code: "es",
			htmlLang: "es",
			dir: "ltr",
			nativeName: "Español",
			strings: {
				pageTitle: "Billetera Mental Bitcoin - BitcoinBrainWallet",
				langLabel: "Idioma",
				tagline: "Herramienta Open Source en JavaScript de Billetera Mental Bitcoin",
				panelTitle: "Billetera Mental",
				downloadOffline: "Descargar versión sin conexión (.html)",
				exporting: "Empaquetando archivo sin conexión...",
				passphrase: "Frase de paso",
				passphrasePlaceholder: "Introduce una frase segura (al menos 15 caracteres aleatorios, UTF-8)",
				showPassphrase: "¿Mostrar?",
				print: "Imprimir",
				confirmPassphrase: "Confirmar",
				confirmPlaceholder: "Vuelve a escribir exactamente la misma frase de paso",
				algorithm: "Algoritmo: SHA256(Frase de paso)",
				compressedAddress: "¿Dirección comprimida?",
				generateWallet: "Generar billetera",
				resultsTitle: "Billetera generada",
				badgePublic: "Pública · Para recibir",
				badgePrivate: "Secreto · No compartir",
				copyBtn: "Copiar",
				copiedBtn: "Copiado",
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
				segwitNoteUncompressed: "No generada: solo el formato de dirección comprimida admite direcciones SegWit (P2WPKH / bc1q). Marca «¿Dirección comprimida?» arriba para generar una dirección SegWit.",
				compressedSegwitHint: "Nota: solo el formato de dirección comprimida admite direcciones SegWit (P2WPKH / bc1q)",
				statusLocal: "✔ Ejecutándose en modo archivo local file:// (recomendado sin conexión para proteger tu clave privada)",
				statusOnline: "⚠ Ejecutándose mediante un protocolo de red. Guarda esta herramienta localmente y ábrela sin conexión.",
				exportFileProtocolAlert:
					"Actualmente en modo archivo local file://. La política de seguridad del navegador impide leer scripts locales para empaquetar.\n\n" +
					"• Para descargar el archivo autónomo sin conexión (.html), abre esta página desde GitHub Pages (o un servidor HTTP local).\n" +
					"• Tu archivo index.html local ya puede utilizarse directamente sin conexión.",
				exportFailedPrefix: "Error al empaquetar el archivo sin conexión: ",
				exportFetchFailed: "Error al cargar el recurso",
				entropyTitle: "Entropía en tiempo real",
				entropyLevelEmpty: "Esperando",
				entropyLevelCritical: "Crítica · Crackeo instantáneo",
				entropyLevelWeak: "Débil · Insegura",
				entropyLevelFair: "Media · Aún riesgosa",
				entropyLevelGood: "Buena · Conviene reforzar",
				entropyLevelStrong: "Fuerte · Segura",
				entropyLevelMax: "Muy fuerte · Techo de clave",
				entropyScale128: "128 (Referencia)",
				entropyScaleMax: "256 bit (Máx. clave 2²⁵⁶)",
				entropyStatLen: "Longitud {chars} car. ({bytes} B)",
				entropyStatUnique: "Únicos {unique}",
				entropyStatPool: "Conjunto ≈{pool}",
				entropyStatPenalty: "Penalización -{penalty} bit",
				entropyStatCapped: "Bruta ≈{raw} bit → tope 256",
				entropyHintEmpty: "Calculada en vivo sobre la primera frase de paso, usando como denominador el máximo de clave privada 256 bit (2²⁵⁶).",
				entropyHintTooShort: "Por debajo del mínimo de {min} caracteres (faltan {need}). Sigue añadiendo caracteres aleatorios.",
				entropyHintCommon: "¡Se detectó una frase común o conocida de billetera mental! Los bots la vacían en segundos; usa una combinación aleatoria.",
				entropyHintPatterns: "Se detectaron repeticiones o secuencias; la entropía efectiva se descontó por seguridad. Mezcla distintos tipos de caracteres.",
				entropyHintLow: "Se recomienda superar 128 bits añadiendo longitud y mezclando mayúsculas, minúsculas, números, símbolos o Unicode.",
				entropyHintStrong: "Supera la referencia segura de 128+ bits (asegúrate de no usar citas públicas, poemas ni frases comunes).",
				entropyHintMax: "Alcanza el techo teórico SHA-256 de 256 bits (2²⁵⁶) (asegúrate de que la frase sea totalmente aleatoria)."
			}
		},
		ar: {
			code: "ar",
			htmlLang: "ar",
			dir: "rtl",
			nativeName: "العربية",
			strings: {
				pageTitle: "محفظة بيتكوين الذهنية - BitcoinBrainWallet",
				langLabel: "اللغة",
				tagline: "أداة مفتوحة المصدر بلغة JavaScript لإنشاء محفظة بيتكوين ذهنية",
				panelTitle: "المحفظة الذهنية",
				downloadOffline: "تنزيل النسخة المستقلة دون اتصال (.html)",
				exporting: "جارٍ تجهيز الملف المستقل...",
				passphrase: "عبارة المرور",
				passphrasePlaceholder: "أدخل عبارة مرور قوية (15 حرفاً عشوائياً على الأقل، يدعم UTF-8)",
				showPassphrase: "إظهار؟",
				print: "طباعة",
				confirmPassphrase: "تأكيد العبارة",
				confirmPlaceholder: "أعد إدخال نفس عبارة المرور بالضبط لتجنب الأخطاء",
				algorithm: "الخوارزمية: SHA256(عبارة المرور)",
				compressedAddress: "عنوان مضغوط؟",
				generateWallet: "توليد المحفظة",
				resultsTitle: "المحفظة المُولَّدة",
				badgePublic: "عام · للاستلام",
				badgePrivate: "سري · لا تشاركه أبداً",
				copyBtn: "نسخ",
				copiedBtn: "تم النسخ",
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
				segwitNoteUncompressed: "لم يُنشأ: يدعم تنسيق العنوان المضغوط فقط عناوين SegWit (P2WPKH / bc1q). حدّد «عنوان مضغوط؟» أعلاه لتوليد عنوان SegWit.",
				compressedSegwitHint: "ملاحظة: يدعم تنسيق العنوان المضغوط فقط عناوين SegWit (P2WPKH / bc1q)",
				statusLocal: "✔ يعمل حالياً في وضع الملف المحلي file:// (موصى به دون اتصال لضمان أمان المفتاح الخاص)",
				statusOnline: "⚠ يعمل حالياً عبر بروتوكول شبكة. يُنصح بحفظ هذه الأداة محلياً وفتحها على جهاز غير متصل بالإنترنت.",
				exportFileProtocolAlert:
					"يعمل حالياً في وضع الملف المحلي file://، وتمنع سياسة أمان المتصفح قراءة ملفات السكربت المجاورة لحزمها.\n\n" +
					"• لتنزيل ملف واحد مستقل للعمل دون اتصال (.html)، افتح هذه الصفحة عبر GitHub Pages (أو خادم HTTP محلي) واضغط على هذا الزر.\n" +
					"• ملف index.html المحلي لديك يعمل بالفعل مباشرةً دون اتصال بالإنترنت.",
				exportFailedPrefix: "فشل إنشاء الملف المستقل دون اتصال: ",
				exportFetchFailed: "فشل تحميل المورد",
				entropyTitle: "الإنتروبيا الفورية لعبارة المرور",
				entropyLevelEmpty: "بانتظار الإدخال",
				entropyLevelCritical: "ضعيفة جداً · سهلة الاختراق فوراً",
				entropyLevelWeak: "ضعيفة · غير آمنة",
				entropyLevelFair: "متوسطة · لا تزال محفوفة بالمخاطر",
				entropyLevelGood: "جيدة · يُنصح بتقويتها",
				entropyLevelStrong: "قوية · مستوى آمن",
				entropyLevelMax: "فائقة القوة · قرب/عند سقف المفتاح",
				entropyScale128: "128 (معيار الأمان)",
				entropyScaleMax: "256 بت (سقف المفتاح 2²⁵⁶)",
				entropyStatLen: "الطول {chars} حرفاً ({bytes} بايت)",
				entropyStatUnique: "فريد {unique}",
				entropyStatPool: "مجموعة الأحرف ≈{pool}",
				entropyStatPenalty: "خصم الأنماط -{penalty} بت",
				entropyStatCapped: "الخام ≈{raw} بت ← السقف 256",
				entropyHintEmpty: "تُحسب فورياً بناءً على عبارة المرور الأولى أعلاه، والمقام هو الحد الأقصى للمفتاح الخاص 256 بت (2²⁵⁶).",
				entropyHintTooShort: "أقل من الحد الأدنى {min} حرفاً (متبقي {need}). استمر في إضافة أحرف عشوائية.",
				entropyHintCommon: "تم رصد عبارة شائعة أو نمط معروف للمحافظ الذهنية! تستبدلها البرامج الآلية خلال ثوانٍ، استخدم تركيبة عشوائية تماماً.",
				entropyHintPatterns: "تم رصد أحرف مكررة أو تسلسلات متتابعة؛ تم خصم جزء من الإنتروبيا احترازياً. نوّع الأحرف واكسر النمط.",
				entropyHintLow: "يُنصح بتجاوز 128 بت عبر زيادة الطول والمزج بين الأحرف الكبيرة والصغيرة والأرقام والرموز أو أحرف Unicode.",
				entropyHintStrong: "تم بلوغ معيار الأمان القوي +128 بت (تأكد أن العبارة ليست مقولة عامة أو بيت شعر أو جملة شائعة).",
				entropyHintMax: "تم بلوغ السقف النظري لمفتاح SHA-256 وهو 256 بت (2²⁵⁶) (تأكد أن العبارة عشوائية تماماً وخاصة بك وحدك)."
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
			var downloadBtn = document.getElementById ? document.getElementById("downloadoffline") : null;
			var nodes = document.querySelectorAll("[data-i18n]");
			for (var i = 0; i < nodes.length; i++) {
				var el = nodes[i];
				var key = el.getAttribute("data-i18n");
				if (Object.prototype.hasOwnProperty.call(lang.strings, key)) {
					if ((el.id === "downloadoffline" || el.id === "downloadofflinelabel") && downloadBtn && downloadBtn.disabled) {
						continue;
					}
					el.textContent = lang.strings[key];
				}
			}

			var placeholderNodes = document.querySelectorAll("[data-i18n-placeholder]");
			for (var p = 0; p < placeholderNodes.length; p++) {
				var pEl = placeholderNodes[p];
				var pKey = pEl.getAttribute("data-i18n-placeholder");
				if (Object.prototype.hasOwnProperty.call(lang.strings, pKey) && pEl.setAttribute) {
					pEl.setAttribute("placeholder", lang.strings[pKey]);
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

		t: function (key, params) {
			var pack = LANGUAGES[currentLang] || LANGUAGES[DEFAULT_LANG];
			var str = Object.prototype.hasOwnProperty.call(pack.strings, key)
				? pack.strings[key]
				: (LANGUAGES[DEFAULT_LANG].strings[key] || key);
			if (params && typeof str === "string") {
				for (var k in params) {
					if (Object.prototype.hasOwnProperty.call(params, k)) {
						str = str.split("{" + k + "}").join(String(params[k]));
					}
				}
			}
			return str;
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
