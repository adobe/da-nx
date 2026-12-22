import { resolveSheetRules } from './sheetRules.js';
import {
  isStructuredContent, structuredContentFromHtml, structuredContentToHtml,
} from './structuredContent.js';

/*
  This is a simple JSON to HTML converter that is used to convert the JSON data
  to HTML for translation. The HTML format can then be modified by the different
  services to their own format. This output format is the format used by GLAAS,
  so no transformation is needed for that service.
*/
import { addInlineDnt, parseInlineRule } from './inlineDnt.js';

const SYSTEM_COLUMNS = [':translate', ':rollout', ':uid', ':regional'];

const setDntAttribute = (el) => {
  el.setAttribute('translate', 'no');
};

const extractNonDataKeys = (obj) => {
  // eslint-disable-next-line no-unused-vars
  const { data, ...nonDataKeys } = obj; // Destructure to exclude 'data'
  return JSON.stringify(nonDataKeys); // Serialize the remaining keys
};

/**
 * Converts sheet or structured content JSON to HTML, marking do-not-translate parts.
 * @param {Object} json - Sheet JSON (single or multi-sheet) or structured content.
 * @param {Object} dntConfig - Parsed DNT config.
 * @param {Object} [options]
 * @param {string} [options.path] - Language-agnostic document path for `/path` rules.
 * @param {Object} [options.schema] - JSON schema of a structured content document.
 * @returns {string} HTML string.
 */
const json2html = (json, dntConfig, { path, schema } = {}) => {
  if (isStructuredContent(json)) return structuredContentToHtml({ json, schema });
  // Support both sheetRule config formats (plain object and Map-like)
  const sheetRules = dntConfig?.sheetRules || dntConfig?.get?.('sheetRules');

  const inlineRules = sheetRules?.filter((rule) => rule.action === 'dnt-inline')
    .map((rule) => parseInlineRule(rule)) || [];
  const contentRules = dntConfig?.contentRules || dntConfig?.get?.('contentRules') || [];
  const isMultiSheet = json[':type'] === 'multi-sheet';

  // Path rules match a single-tab sheet by its `:sheetname` (DA's default is `data`).
  const {
    sheets: configSheets,
    sheetToColumns: configSheetToColumns,
    universalColumns: configUniversalColumns,
    allSheets,
  } = resolveSheetRules({
    dntConfig,
    path,
    singleTabName: isMultiSheet ? undefined : json[':sheetname'] || 'data',
  });
  /**
   * Checks a cell value against `dnt-sheet-rules`, ignoring case.
   * @param {string} text - Cell value.
   * @returns {boolean} True when any rule matches.
   */
  const isTextInDntRules = (text) => sheetRules && sheetRules
    .some((rule) => {
      if (rule.action === 'dnt-inline') return false;
      if (rule.condition === 'exists') {
        return true;
      }
      // Rule values are lowercased in `extractPattern`.
      const value = String(text).toLowerCase();
      const matchTexts = rule.match;
      return (rule.condition === 'equals' && matchTexts.includes(value)) || (rule.condition === 'beginsWith' && matchTexts.some((matchText) => value.startsWith(matchText)));
    });

  const createSheetDiv = (dataJson, name, dntInfo) => {
    let isDntAttributeSet = false;
    const { sheets, sheetToColumns, universalColumns } = dntInfo;
    const { data } = dataJson;
    const div = document.createElement('div');
    const sheetAttrs = extractNonDataKeys(dataJson);
    div.setAttribute('sheet-attrs', sheetAttrs);
    div.setAttribute('name', name);
    div.setAttribute('data-type', 'sheet');
    if (allSheets || sheets.includes(name)) {
      setDntAttribute(div);
      isDntAttributeSet = true;
    }
    if (data?.length > 0) {
      data.forEach((jsonObject) => {
        const rowDiv = div.appendChild(document.createElement('div'));
        rowDiv.setAttribute('data-type', 'row');
        const hasTranslateColumn = Object.hasOwn(jsonObject, ':translate');
        const shouldRowBeTranslated = !hasTranslateColumn || (jsonObject[':translate'] && jsonObject[':translate'].toLowerCase() === 'yes');
        let isRowSetAsDnt = false;
        if (!shouldRowBeTranslated) {
          setDntAttribute(rowDiv);
          isRowSetAsDnt = true;
        }
        const keys = Object.keys(jsonObject);
        keys.forEach((key) => {
          const colDiv = rowDiv.appendChild(document.createElement('div'));
          const text = jsonObject[key];
          if (!isDntAttributeSet
            && !isRowSetAsDnt
            && (universalColumns.includes(key)
              || sheetToColumns.get(name)?.includes(key)
              || isTextInDntRules(text))
          ) {
            setDntAttribute(colDiv);
          }
          colDiv.setAttribute('key', key);
          colDiv.setAttribute('data-type', 'col');
          if (text.includes('|')) {
            colDiv.setAttribute('segmented', 'yes');
            text.split('|').forEach((splitText) => {
              const segmentSpan = colDiv.appendChild(document.createElement('p'));
              segmentSpan.textContent = splitText.trim();
            });
          } else {
            colDiv.textContent = text;
          }
          addInlineDnt({ root: colDiv, rules: inlineRules, contentRules });
        });
      });
    }
    return div;
  };

  const getDntInfo = (dntJson) => {
    const dntInfo = {
      sheets: [...configSheets],
      sheetToColumns: new Map(configSheetToColumns),
      universalColumns: [...SYSTEM_COLUMNS, ...configUniversalColumns],
    };
    const { data } = dntJson || {};
    if (data?.length > 0) {
      dntInfo.sheets.push('dnt', 'non-default');
      data.forEach((jsonObject) => {
        const dntSheet = jsonObject['dnt-sheet'];
        const dntColumnsStr = jsonObject['dnt-columns'];
        if (dntColumnsStr === '*') {
          dntInfo.sheets.push(dntSheet);
        } else {
          const dntColumns = dntColumnsStr.split(',').map((columnName) => columnName.trim());
          if (dntSheet === '*') {
            dntInfo.universalColumns.push(...dntColumns);
          } else {
            dntInfo.sheetToColumns.set(dntSheet, dntColumns);
          }
        }
      });
    }
    return dntInfo;
  };

  const html = document.createElement('html');
  const body = document.createElement('body');
  html.appendChild(body);

  const jsonCopy = { ...json };

  if (isMultiSheet) {
    const dntInfo = getDntInfo(jsonCopy?.dnt);
    jsonCopy[':names'].sort().forEach((name) => {
      body.appendChild(createSheetDiv(jsonCopy[name], name, dntInfo));
      delete jsonCopy[name];
    });
  } else {
    body.appendChild(createSheetDiv(jsonCopy, 'default', getDntInfo()));
    delete jsonCopy.data;
  }

  // Save any remaining top-level attributes
  delete jsonCopy[':type'];
  delete jsonCopy[':names'];
  body.setAttribute('top-attrs', JSON.stringify(jsonCopy));

  return html.outerHTML;
};

const html2json = (html) => {
  const parser = new DOMParser();
  const htmlDom = parser.parseFromString(html, 'text/html');
  const structured = structuredContentFromHtml(htmlDom);
  if (structured) return structured;

  const sheets = htmlDom.querySelectorAll('body > div[data-type="sheet"]');
  const isSingleSheet = sheets.length === 1;
  const jsonData = {};

  const topLevelAttrs = JSON.parse(htmlDom.body.getAttribute('top-attrs'));
  if (topLevelAttrs) {
    Object.assign(jsonData, topLevelAttrs);
  }

  jsonData[':type'] = isSingleSheet ? 'sheet' : 'multi-sheet';
  if (!isSingleSheet) {
    jsonData[':names'] = [];
  }
  sheets.forEach((sheet) => {
    const name = sheet.getAttribute('name');
    let jsonElement = jsonData;
    if (!isSingleSheet) {
      jsonData[':names'].push(name);
      jsonData[name] = {};
      jsonElement = jsonData[name];
    }
    const sheetAttrs = JSON.parse(sheet.getAttribute('sheet-attrs'));
    Object.assign(jsonElement, sheetAttrs);
    jsonElement.data = [];
    sheet.querySelectorAll('div[data-type="row"]').forEach((row) => {
      const columns = row.children;
      const columnsArray = Array.from(columns);
      const columnJson = {};
      columnsArray.forEach((column) => {
        let value = column.textContent;
        if (column.getAttribute('segmented') === 'yes') {
          const segmentParagraphs = column.children;
          const segmentParagraphArray = Array.from(segmentParagraphs).map((el) => el.textContent);
          value = segmentParagraphArray.join(' | ');
        }
        columnJson[column.getAttribute('key')] = value;
      });
      jsonElement.data.push(columnJson);
    });
  });
  return JSON.stringify(jsonData);
};

export { json2html, html2json };
