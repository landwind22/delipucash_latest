const { withMainActivity } = require("expo/config-plugins");

const IMPORT_STATEMENT_KT =
  "import com.facebook.react.uimanager.DisplayMetricsHolder";
const IMPORT_STATEMENT_JAVA =
  "import com.facebook.react.uimanager.DisplayMetricsHolder;";
const REFRESH_CALL_KT = "DisplayMetricsHolder.initDisplayMetrics(this)";
const REFRESH_CALL_JAVA = "DisplayMetricsHolder.initDisplayMetrics(this);";
const REFRESH_LINE_RE =
  /^[ \t]*DisplayMetricsHolder\.initDisplayMetrics\(this\);?[ \t]*(?:\/\/[^\r\n]*)?\r?$/m;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function insertImport(contents, importLine) {
  const importRe = new RegExp(`^[ \\t]*${escapeRegExp(importLine)}\\r?$`, "m");
  if (importRe.test(contents)) return contents;
  const packageMatch = contents.match(/^package\s+[^\r\n]+/m);
  if (!packageMatch) return contents;
  const insertPos = packageMatch.index + packageMatch[0].length;
  return (
    contents.slice(0, insertPos) +
    `\n${importLine}` +
    contents.slice(insertPos)
  );
}

/**
 * @param {string} contents
 * @param {string} language
 * @returns {string}
 */
function applyFontScaleRelayout(contents, language) {
  if (language !== "kt" && language !== "java") return contents;
  const importLine =
    language === "kt" ? IMPORT_STATEMENT_KT : IMPORT_STATEMENT_JAVA;
  const refreshCall = language === "kt" ? REFRESH_CALL_KT : REFRESH_CALL_JAVA;
  let next = insertImport(contents, importLine);
  if (!REFRESH_LINE_RE.test(next)) {
    next = next.replace(
      /^([ \t]*)(super\.onCreate\([^)]*\);?)/m,
      `$1${refreshCall}\n$1$2`,
    );
  }
  return next;
}

function withFontScaleRelayout(config) {
  return withMainActivity(config, (modConfig) => {
    modConfig.modResults.contents = applyFontScaleRelayout(
      modConfig.modResults.contents,
      modConfig.modResults.language,
    );
    return modConfig;
  });
}

withFontScaleRelayout.applyFontScaleRelayout = applyFontScaleRelayout;

module.exports = withFontScaleRelayout;
