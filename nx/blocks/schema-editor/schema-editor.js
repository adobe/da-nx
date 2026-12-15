import { html, LitElement, nothing } from 'da-lit';
import { loadStyle } from '../../../nx2/utils/utils.js';
import { loadHrefSvg } from '../../../nx2/utils/svg.js';
import { loadSchemas, saveSchema, deleteSchema, loadCodeMirror, updateCodeMirror } from './utils/utils.js';
import renderVisualEditor from './visual-editor.js';

import '../../../nx2/public/sl/components.js';
import '../shared/path/path.js';

const ALERT_ICONS = {
  info: '/img/icons/s2-icon-infocircle-20-n.svg',
  warning: '/img/icons/s2-icon-alertdiamond-20-n.svg',
  success: '/img/icons/s2-icon-checkmarkcircle-20-n.svg',
};

const EL_NAME = 'nx-schema-editor';
const METADATA_SCHEMA_REF = 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0';
const DEFAULT_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'New schema',
  type: 'object',
  properties: {
    metadata: { title: 'Metadata', $ref: METADATA_SCHEMA_REF },
    data: { title: 'New schema', type: 'object', properties: {} },
  },
  required: ['metadata', 'data'],
  additionalProperties: false,
};

/**
 * Format SDK schema issues with a readable schema location.
 * @param {Object[]} issues Validation issues with `message`, `reason`, and `schemaPath` fields.
 * @returns {string[]} Deduplicated issue descriptions.
 */
function describeSchemaIssues(issues) {
  const lines = issues.map((issue) => {
    // The SDK supplies the human `message` and points at the schema source via
    // `schemaPath` ($refs re-rooted at their $def). Root is '/' — show a
    // friendly label there. Strip the message's trailing period before the
    // location suffix so it reads as one clause.
    const where = issue.schemaPath && issue.schemaPath !== '/' ? `#${issue.schemaPath}` : 'the schema root';
    const what = (issue.message || issue.reason || '').replace(/\.$/, '');
    return `${what} (at ${where})`;
  });
  // Distinct schema locations may collapse to the same line (a shared $def).
  return [...new Set(lines)];
}

const style = await loadStyle(import.meta.url);
const icons = (await Promise.all(
  Object.values(ALERT_ICONS).map((path) => loadHrefSvg(path)),
)).filter(Boolean);

class SchemaEditor extends LitElement {
  static properties = {
    _org: { state: true },
    _site: { state: true },
    _alert: { state: true },
    _schemaErrors: { state: true },
    _schemas: { state: true },
    _currentSchema: { state: true },
    _createNew: { state: true },
    _formSchema: { state: true },
    _activeTab: { state: true },
    _selectedPath: { state: true },
    _collapsedPaths: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this.shadowRoot.append(...icons);
  }

  /**
   * Synchronize schema state with CodeMirror after Lit updates changed properties.
   * @param {Map<string, unknown>} props Lit map of changed reactive properties.
   */
  updated(props) {
    if (props.has('_currentSchema') || props.has('_createNew')) {
      const entry = this._schemas?.[this._currentSchema];
      // A malformed schema keeps its raw text so it can be repaired in the editor;
      // anything else renders the parsed schema (falling back to a new one).
      const doc = entry?.status === 'invalid-json'
        ? entry.raw
        : JSON.stringify(entry?.schema ?? DEFAULT_SCHEMA, null, 2);

      this._formSchema = entry?.status === 'loaded'
        ? JSON.parse(JSON.stringify(entry.schema))
        : JSON.parse(JSON.stringify(DEFAULT_SCHEMA));
      this._activeTab = entry?.status === 'invalid-json' ? 'json' : 'form';
      this._selectedPath = [];
      this._collapsedPaths = [];
      if (this.codeEditor) {
        if (!this._editor) {
          this._editor = loadCodeMirror(this.codeEditor, doc);
        } else {
          updateCodeMirror(this._editor, doc);
        }
      }

      // Flag a saved schema that's broken so the author isn't editing it blind.
      if (this._currentSchema) this.validateCurrent();
      return;
    }

    // Keep both tabs in sync while the visual form is active.
    if (props.has('_formSchema') && this._activeTab === 'form' && this._editor) {
      updateCodeMirror(this._editor, JSON.stringify(this._formSchema, null, 2));
    }
  }

  // Lazily loaded on first use to keep the SDK bundle out of the editor's load.
  /**
   * Validate a schema with the structured-content SDK.
   * @param {Object} schema JSON Schema document to validate.
   * @returns {Promise<Object>} SDK validation result, including `valid` and `schemaIssues`.
   */
  async runValidation(schema) {
    const { validateSchema } = await import('../../deps/da-sc-sdk/dist/index.js');
    return validateSchema({ schema });
  }

  async validateCurrent() {
    const id = this._currentSchema;
    const entry = this._schemas?.[id];
    if (!entry) return;

    if (entry.status === 'invalid-json') {
      this._schemaErrors = { message: 'This schema contains invalid JSON. Correct the syntax and save to continue.' };
      return;
    }

    const { valid, schemaIssues } = await this.runValidation(entry.schema);
    // Selection may have changed while the validator loaded.
    if (this._currentSchema !== id) return;
    if (!valid) {
      this._activeTab = 'json';
      this._schemaErrors = {
        message: 'This schema has validation errors:',
        issues: describeSchemaIssues(schemaIssues),
      };
      return;
    }
    this._schemaErrors = undefined;
  }

  /**
   * Load schemas for the org and optional site reported by the detail event.
   * @param {{detail: {org?: string, site?: string}}} event
   * Event carrying the selected org and site.
   */
  async handleDetail({ detail }) {
    this._org = detail.org;
    this._site = detail.site;

    if (!this._org) {
      this._alert = { type: 'warning', message: 'Please enter an org/site to view schemas.' };
      return;
    }

    const schemas = await loadSchemas(this._org, this._site).catch(() => undefined);
    if (!schemas) {
      this._editor?.destroy();
      this._editor = undefined;
      this._schemas = undefined;
      this._createNew = undefined;
      this._currentSchema = undefined;
      this._alert = { type: 'warning', message: 'Could not load schemas. Reload the page to try again.' };
      return;
    }

    // We at least have an org, but the schemas are empty
    if (!Object.keys(schemas).length) {
      this._schemas = {};
      this._createNew = true;
      this._alert = { type: 'warning', message: 'No schemas found. Please create one.' };
      return;
    }

    this._schemas = schemas;
    this.setDefault();
  }

  setDefault() {
    this._createNew = undefined;
    this._alert = { type: 'info', message: 'Select a schema to edit.' };
    ([this._currentSchema] = Object.keys(this._schemas));
  }

  getPrefix() {
    const prefix = `/${this._org}`;
    return this._site ? `${prefix}/${this._site}` : prefix;
  }

  handleSchemaChange({ target }) {
    if (target.value === 'nx-new-schema') {
      this._createNew = true;
      // Remove any existing schema
      this._currentSchema = undefined;
      // Drop any validation errors from the previously selected schema.
      this._schemaErrors = undefined;
      return;
    }
    this._currentSchema = target.value;
    this._schemaErrors = undefined;
  }

  /**
   * Switch editor modes, validating JSON before opening the visual editor.
   * @param {'form'|'json'} tab Tab to activate.
   */
  async handleTabChange(tab) {
    if (tab === this._activeTab) return;
    if (tab === 'form') {
      let schema;
      try {
        schema = JSON.parse(this._editor.state.doc.toString());
      } catch (e) {
        this._schemaErrors = { message: 'Fix the JSON syntax before opening the visual editor:', issues: [e.message] };
        return;
      }
      const { valid, schemaIssues } = await this.runValidation(schema);
      if (!valid) {
        this._schemaErrors = {
          message: 'This schema uses features the visual editor cannot edit:',
          issues: describeSchemaIssues(schemaIssues),
        };
        return;
      }
      this._formSchema = schema;
    }
    this._activeTab = tab;
    this._schemaErrors = undefined;
  }

  /**
   * Set or remove a value at a path in the current schema.
   * @param {string[]} path Schema object path expressed as key segments.
   * @param {*} value Value to assign; `undefined` removes the path's final key.
   */
  setSchemaValue(path, value) {
    const schema = JSON.parse(JSON.stringify(this._formSchema ?? DEFAULT_SCHEMA));
    let node = schema;
    path.slice(0, -1).forEach((key) => {
      node[key] ??= {};
      node = node[key];
    });
    const [key] = path.slice(-1);
    if (value === undefined) delete node[key];
    else node[key] = value;
    this._formSchema = schema;
  }

  /**
   * Add a string property to an object schema and select the new field.
   * @param {string[]} path Path segments to the object schema receiving the property.
   */
  addProperty(path) {
    const schema = JSON.parse(JSON.stringify(this._formSchema ?? DEFAULT_SCHEMA));
    const parent = path.reduce((node, key) => node?.[key], schema);
    const properties = parent.properties ?? {};
    let key = 'field';
    let suffix = 2;
    while (Object.hasOwn(properties, key)) {
      key = `field-${suffix}`;
      suffix += 1;
    }
    parent.properties = { ...properties, [key]: { type: 'string' } };
    this._formSchema = schema;
    this._selectedPath = [...path, 'properties', key];
  }

  /**
   * Remove a property and its required-list entry from an object schema.
   * @param {string[]} path Path segments to the parent object schema.
   * @param {string} key Property name to remove.
   */
  removeProperty(path, key) {
    const schema = JSON.parse(JSON.stringify(this._formSchema ?? DEFAULT_SCHEMA));
    const parent = path.reduce((node, segment) => node?.[segment], schema);
    const properties = { ...(parent.properties ?? {}) };
    delete properties[key];
    parent.properties = properties;
    parent.required = (parent.required ?? []).filter((name) => name !== key);
    if (!parent.required.length) delete parent.required;
    this._formSchema = schema;
    this._selectedPath = path;
  }

  /**
   * Rename a property while preserving its schema and required status.
   * @param {string[]} path Path segments to the parent object schema.
   * @param {string} oldKey Current property name.
   * @param {string} newKey Requested property name.
   */
  renameProperty(path, oldKey, newKey) {
    const key = newKey.trim();
    if (!key || key === oldKey) return;
    const schema = JSON.parse(JSON.stringify(this._formSchema ?? DEFAULT_SCHEMA));
    const parent = path.reduce((node, segment) => node?.[segment], schema);
    const properties = { ...(parent.properties ?? {}) };
    if (Object.hasOwn(properties, key)) return;
    properties[key] = properties[oldKey];
    delete properties[oldKey];
    parent.properties = properties;
    parent.required = (parent.required ?? []).map((name) => (name === oldKey ? key : name));
    this._formSchema = schema;
    this._selectedPath = [...path, 'properties', key];
  }

  /**
   * Add or remove a property name from an object's `required` list.
   * @param {string[]} path Path segments to the parent object schema.
   * @param {string} key Property name whose required state changes.
   * @param {boolean} required Whether the property must be present.
   */
  setRequired(path, key, required) {
    const schema = JSON.parse(JSON.stringify(this._formSchema ?? DEFAULT_SCHEMA));
    const parent = path.reduce((node, segment) => node?.[segment], schema);
    const names = new Set(parent.required ?? []);
    if (required) names.add(key);
    else names.delete(key);
    parent.required = [...names];
    if (!parent.required.length) delete parent.required;
    this._formSchema = schema;
  }

  /**
   * Change a field's schema type, initializing the object, array, or ref shape.
   * @param {string[]} path Path segments to the field schema being changed.
   * @param {string} type New visual-editor field type: string, number, integer, boolean,
   * object, array, or reference.
   */
  changeFieldType(path, type) {
    const current = path.reduce((node, key) => node?.[key], this._formSchema);
    const next = {
      title: current?.title,
      description: current?.description,
      readOnly: current?.readOnly,
      default: current?.default,
    };
    if (type === 'reference') next.$ref = current?.$ref ?? '';
    else {
      next.type = type;
      if (type === 'object') next.properties = {};
      if (type === 'array') next.items = { type: 'string' };
    }
    this.setSchemaValue(path, next);
  }

  /**
   * Read a schema node by its key-segment path.
   * @param {string[]} path Path segments from the schema root.
   * @returns {Object|undefined} Schema node at the path, if present.
   */
  getSchemaNode(path) {
    return path.reduce((node, key) => node?.[key], this._formSchema);
  }

  /**
   * Select a schema node for editing in the inspector.
   * @param {string[]} path Path segments to the node.
   */
  selectSchemaNode(path) {
    this._selectedPath = path;
  }

  /**
   * Check whether a schema path is selected in the inspector.
   * @param {string[]} path Path segments to compare with the current selection.
   * @returns {boolean} Whether the path is selected.
   */
  isSelected(path) {
    return JSON.stringify(this._selectedPath ?? []) === JSON.stringify(path);
  }

  /**
   * Check whether the children at a schema path are collapsed in the tree.
   * @param {string[]} path Path segments to the object or array schema.
   * @returns {boolean} Whether the path's children are collapsed.
   */
  isCollapsed(path) {
    return (this._collapsedPaths ?? []).includes(JSON.stringify(path));
  }

  /**
   * Toggle the collapsed state of a schema node's children.
   * @param {string[]} path Path segments to the object or array schema.
   */
  toggleChildren(path) {
    const key = JSON.stringify(path);
    const collapsed = new Set(this._collapsedPaths ?? []);
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    this._collapsedPaths = [...collapsed];
  }

  /**
   * Check whether a field can contain nested schema nodes.
   * @param {Object} field Schema node to inspect.
   * @returns {boolean} Whether the field is an object or array.
   */
  hasSchemaChildren(field) {
    return field.type === 'object' || field.type === 'array';
  }

  /**
   * Render the expand/collapse control for a schema tree node.
   * @param {string[]} path Path segments to the node whose children are toggled.
   */
  renderTreeToggle(path) {
    const collapsed = this.isCollapsed(path);
    return html`<button type="button" class="tree-toggle" aria-label=${collapsed ? 'Expand fields' : 'Collapse fields'}
      aria-expanded=${!collapsed} @click=${() => this.toggleChildren(path)}>
      <span aria-hidden="true">${collapsed ? '›' : '⌄'}</span>
    </button>`;
  }

  /**
   * Get the visual-editor label for a field's schema type.
   * @param {Object} field Schema node to label.
   * @returns {string} Human-readable field type label.
   */
  getFieldType(field) {
    if (field?.$ref) return 'Reference';
    return ({
      string: 'Text',
      number: 'Number',
      integer: 'Whole number',
      boolean: 'Yes / no',
      object: 'Group',
      array: 'List',
    })[field?.type] ?? 'Text';
  }

  async handleDelete() {
    const id = this._currentSchema;
    const prefix = this.getPrefix();
    const result = await deleteSchema(prefix, id);
    if (result.error) {
      this.newInput.error = result.error;
      return;
    }
    delete this._schemas[id];
    this.setDefault();
  }

  /**
   * Validate and save the current schema, creating it when requested.
   * @param {boolean} isUpdate Whether to save over the currently selected schema.
   */
  async handleSave(isUpdate) {
    const id = isUpdate && this._currentSchema ? this._currentSchema : this.newInput?.value;
    if (this._createNew && !id) {
      this._alert = { type: 'warning', message: 'Please enter a schema name before saving.' };
      return;
    }
    const content = this._activeTab === 'form'
      ? JSON.stringify(this._formSchema, null, 2)
      : this._editor.state.doc.toString();

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      this._schemaErrors = {
        message: 'This schema has invalid JSON and cannot be saved:',
        issues: [e.message],
      };
      return;
    }

    // Structural validation against the SC engine. A schema it can't compile
    // is unusable, so block the save and surface the issues rather than
    // persisting something no form can consume. The default template is seeded
    // valid so a new schema isn't trapped by this gate.
    const { valid, schemaIssues } = await this.runValidation(parsed);
    if (!valid) {
      this._schemaErrors = {
        message: 'This schema has validation errors and cannot be saved:',
        issues: describeSchemaIssues(schemaIssues),
      };
      return;
    }

    const prefix = this.getPrefix();
    const result = await saveSchema(prefix, id, content, { create: !!this._createNew });
    if (result.error) {
      this.newInput.error = result.error;
      return;
    }
    this._schemas[id] = { status: 'loaded', schema: parsed };
    if (this._createNew) {
      this._createNew = undefined;
      this._currentSchema = id;
    }
    this._schemaErrors = undefined;
    this._alert = { type: 'success', message: 'Schema saved.' };
  }

  handleNewInput({ target }) {
    target.value = target.value.replaceAll(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  }

  get newInput() {
    return this.shadowRoot.querySelector('[name="new-schema"]');
  }

  get codeEditor() {
    return this.shadowRoot.querySelector('.nx-codemirror');
  }

  // Programatically make the select so lit doesn't keep old options
  get schemaSelect() {
    // Make a synthetic list with a "new schema" entry (same tagged shape).
    const schemas = { ...this._schemas, 'nx-new-schema': { status: 'loaded', schema: { title: 'New schema' } } };
    const select = document.createElement('sl-select');
    const options = Object.keys(schemas).map((key) => {
      const option = document.createElement('option');
      option.value = key;
      // A malformed schema has no parsed title, so fall back to its name.
      option.innerText = schemas[key].schema?.title || key;
      return option;
    });
    if (this._currentSchema) select.value = this._currentSchema;
    select.append(...options);
    select.addEventListener('change', (e) => { this.handleSchemaChange(e); });
    return select;
  }

  renderSelectSchema() {
    return html`
      ${this.schemaSelect}
      <sl-button class="negative outline" @click=${this.handleDelete}>Delete schema</sl-button>
      <sl-button @click=${() => this.handleSave(true)}>Save schema</sl-button>`;
  }

  renderNewSchema() {
    return html`
      <sl-input type="text" name="new-schema" placeholder="new-schema-name" @input=${this.handleNewInput}></sl-input>
      <sl-button class="primary outline" @click=${this.setDefault}>Cancel</sl-button>
      <sl-button @click=${() => this.handleSave(false)}>Save schema</sl-button>
    `;
  }

  renderEditor() {
    return html`
      <div class="schema-select-wrapper">
        ${!this._schemas || this._createNew ? this.renderNewSchema() : this.renderSelectSchema()}
      </div>
      ${this.renderSchemaErrors()}
      <div class="schema-editor-tabs" role="tablist" aria-label="Schema editing mode">
        <button type="button" role="tab" aria-selected=${this._activeTab === 'form'}
          class=${this._activeTab === 'form' ? 'active' : ''} @click=${() => this.handleTabChange('form')}>Visual editor</button>
        <button type="button" role="tab" aria-selected=${this._activeTab === 'json'}
          class=${this._activeTab === 'json' ? 'active' : ''} @click=${() => this.handleTabChange('json')}>JSON</button>
      </div>
      <div role="tabpanel" ?hidden=${this._activeTab !== 'form'}>
        ${this._formSchema ? renderVisualEditor({
          editor: this,
          schema: this._formSchema,
          selectedPath: this._selectedPath,
          setSchemaError: (error) => { this._schemaErrors = error; },
        }) : nothing}
      </div>
      <div class="nx-codemirror" role="tabpanel" ?hidden=${this._activeTab !== 'json'}></div>
    `;
  }

  renderAlert() {
    if (!this._alert) return nothing;

    return html`
      <div class="nx-alert ${this._alert.type || 'info'}">
        <svg class="icon"><use href="${ALERT_ICONS[this._alert.type || 'info']}"/></svg>
        <p>${this._alert.message}</p>
      </div>
    `;
  }

  renderSchemaErrors() {
    if (!this._schemaErrors) return nothing;

    const { message, issues } = this._schemaErrors;
    return html`
      <div class="nx-schema-errors" role="alert">
        <p class="nx-schema-errors-title">${message}</p>
        ${Array.isArray(issues) && issues.length
    ? html`<ul>${issues.map((issue) => html`<li>${issue}</li>`)}</ul>`
    : nothing}
      </div>
    `;
  }

  render() {
    return html`
      <nx-path label="Load schemas" @details=${this.handleDetail}></nx-path>
      <h1>Schema Editor</h1>
      ${this.renderAlert()}
      ${this._schemas ? this.renderEditor() : nothing}
    `;
  }
}

customElements.define(EL_NAME, SchemaEditor);

export default function init(el) {
  el.replaceChildren();
  let cmp = el.querySelector(EL_NAME);
  if (!cmp) {
    cmp = document.createElement(EL_NAME);
    el.append(cmp);
  }
}
