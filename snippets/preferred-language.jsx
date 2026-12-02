const languageLinks = {
  fr: ["Français", "fr", "Lire la documentation en français"],
  ja: ["日本語", "ja", "日本語のドキュメントを読む"],
  de: ["Deutsch", "de", "Dokumentation auf Deutsch lesen"],
  pt: ["Português", "pt", "Ler a documentação em português"],
  es: ["Español", "es", "Leer la documentación en español"],
  it: ["Italiano", "it", "Leggi la documentazione in italiano"],
  tr: ["Türkçe", "tr", "Belgeleri Türkçe okuyun"],
  zh: ["简体中文", "zh", "阅读简体中文文档"],
  "zh-hant": ["繁體中文", "zh-Hant", "閱讀繁體中文文件"],
};

export const PreferredLanguage = () => {
  const [language, setLanguage] = useState(null);

  useEffect(() => {
    const preference = document.cookie.match(/(?:^|;\s*)rr_locale=([a-z-]+)(?:;|$)/)?.[1];
    if (preference && Object.hasOwn(languageLinks, preference)) {
      setLanguage(preference);
    }
  }, []);

  if (!language) return null;

  const [name, languageTag, label] = languageLinks[language];
  // Mintlify adds the deployment prefix to links authored as MDX, but not to this DOM link.
  const basePath = /^\/docs(?:\/|$)/.test(window.location.pathname) ? "/docs" : "";
  return (
    <p className="rr-preferred-language" lang={languageTag}>
      <a href={`${basePath}/${language}`} hrefLang={languageTag} aria-label={label}>
        {name} · {label}
      </a>
    </p>
  );
};
