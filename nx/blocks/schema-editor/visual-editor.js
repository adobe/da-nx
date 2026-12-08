import { html, nothing } from 'da-lit';

const METADATA_SCHEMA_PREFIX = 'https://headless.adobe.net/schemas/shared/metadata/versions/';

/**
 * Create a unique control id from a schema path.
 * @param {string[]} path Path segments identifying a schema value.
 * @returns {string} Stable id for the form control at that path.
 */
const getControlId = (path) => `schema-control-${path.map((part) => `${String(part).length}:${part}`).join('')}`;

/**
 * Render the visual schema builder for the selected schema node.
 * @param {Object} options Renderer inputs.
 * @param {Object} options.editor Schema editor instance that owns schema state
 * and mutation methods.
 * @param {Object} options.schema Schema document being rendered.
 * @param {string[]} [options.selectedPath=[]] Path segments for the currently selected schema node.
 * @param {Function} options.setSchemaError Callback for showing an editor-level validation error.
 */
export default function renderVisualEditor({ editor, schema, selectedPath, setSchemaError }) {
  const isDocumentSchema = schema?.properties?.metadata?.$ref?.startsWith(METADATA_SCHEMA_PREFIX)
    && schema?.properties?.data;
  const contentPath = isDocumentSchema ? ['properties', 'data'] : [];
  const contentSchema = contentPath.reduce((node, key) => node?.[key], schema);

  /**
   * Render a shared text input that writes its value to a schema path.
   * @param {Object} options Text input configuration.
   * @param {string} options.label Label displayed above the input.
   * @param {*} options.value Current input value.
   * @param {string[]} options.path Path segments to the schema value being edited.
   * @param {string} [options.type='text'] HTML input type.
   * @param {string} [options.placeholder=''] Placeholder displayed when the value is empty.
  */
  const renderTextField = ({ label, value, path, type = 'text', placeholder = '' }) => {
    const id = getControlId(path);
    return html`<sl-input id=${id} name=${id} label=${label} type=${type}
      .value=${value ?? ''} placeholder=${placeholder}
      @input=${(event) => {
        const raw = event.target.value;
        const property = path.at(-1);
        let next = raw || undefined;
        if (type === 'number') next = raw === '' ? undefined : Number(raw);
        if (property === 'enum') next = raw.trim() ? raw.split('\n').map((item) => item.trim()).filter(Boolean) : undefined;
        editor.setSchemaValue(path, next);
      }}></sl-input>`;
  };

  /**
   * Render the enum values for a schema field.
   * @param {Object} field Schema node whose `enum` values are edited.
   * @param {string[]} path Path segments to the field schema.
  */
  const renderEnumField = (field, path) => {
    const options = Array.isArray(field.enum)
      ? field.enum.map((value) => JSON.stringify(value)).join('\n')
      : '';
    const id = getControlId([...path, 'enum']);
    return html`<sl-textarea id=${id} name=${id} label="Options (one JSON value per line)"
        rows="3" .value=${options} placeholder="Optional; creates a dropdown"
        @input=${(event) => {
          const lines = event.target.value.split('\n').map((line) => line.trim()).filter(Boolean);
          const values = lines.map((line) => {
            try {
              return JSON.parse(line);
            } catch {
              return line;
            }
          });
          editor.setSchemaValue([...path, 'enum'], values.length ? values : undefined);
        }}></sl-textarea>`;
  };

  /**
   * Render a select input for a schema value.
   * @param {Object} options Select input configuration.
   * @param {string} options.label Label displayed above the select.
   * @param {string} [options.value] Currently selected option value.
   * @param {string[]} options.path Path segments to update when no callback is supplied.
   * @param {Array<[string, string]>} options.options Pairs of option values and labels.
   * @param {Function} [options.onChange] Optional callback that receives the selected value.
  */
  const renderSelectField = ({ label, value, path, options, onChange }) => {
    const id = getControlId(path);
    return html`<sl-select id=${id} name=${id} label=${label} aria-label=${label}
      .value=${value ?? ''} @change=${(event) => {
        if (onChange) onChange(event.target.value);
        else editor.setSchemaValue(path, event.target.value || undefined);
      }}>
      ${options.map(([name, text]) => html`<option value=${name} ?selected=${(value ?? '') === name}>${text}</option>`)}
    </sl-select>`;
  };

  const renderer = {};

  /**
   * Render the named properties of an object schema.
   * @param {Object} parentSchema Object schema whose `properties` are rendered.
   * @param {string[]} path Path segments to the parent schema.
   */
  renderer.renderProperties = (parentSchema, path) => {
    const properties = parentSchema?.properties ?? {};
    return html`<div class="structure-group ${path.length ? 'nested-group' : ''}">
      ${Object.keys(properties).length
    ? html`<ul class="structure-list">
        ${Object.entries(properties).map(([key, field]) => renderer.renderPropertyNode(key, field, [...path, 'properties', key], path))}
      </ul>`
    : html`<p class="empty-fields">No fields yet. Add one to start building this schema.</p>`}
      <sl-button class="primary outline add-field" @click=${() => editor.addProperty(path)}>
        <span aria-hidden="true">+</span> Add field
      </sl-button>
    </div>`;
  };

  /**
   * Render one named property and its nested object or array children.
   * @param {string} key Property name in the parent schema.
   * @param {Object} field Schema node for the property.
   * @param {string[]} path Path segments to the property schema.
   * @param {string[]} parentPath Path segments to the object containing the property.
   */
  renderer.renderPropertyNode = (key, field, path, parentPath) => {
    const required = (editor.getSchemaNode(parentPath)?.required ?? []).includes(key);
    return html`<li class="structure-node">
      <div class="structure-row">
        ${editor.hasSchemaChildren(field) ? editor.renderTreeToggle(path) : nothing}
        <button type="button" class="structure-select" aria-pressed=${editor.isSelected(path)}
          @click=${() => editor.selectSchemaNode(path)}>
          <span class="structure-name">${field.title || key}</span>
          ${field.title ? html`<span class="structure-key">${key}</span>` : nothing}
        </button>
        <span class="type-badge">${editor.getFieldType(field)} ${required ? html`<span class="required-badge">*</span>` : nothing}</span>
      </div>
      <div class="tree-children" ?hidden=${editor.isCollapsed(path)}>${renderer.renderSchemaChildren(field, path)}</div>
    </li>`;
  };

  /**
   * Render nested properties or an array's item schema.
   * @param {Object} field Object or array schema node.
   * @param {string[]} path Path segments to the schema node.
   */
  renderer.renderSchemaChildren = (field, path) => {
    if (field.type === 'object') return renderer.renderProperties(field, path);
    if (field.type !== 'array') return nothing;

    const items = field.items ?? { type: 'string' };
    const itemsPath = [...path, 'items'];
    return html`<ul class="structure-list nested-list">
      <li class="structure-node">
        <div class="structure-row">
          <button type="button" class="structure-select item-select" aria-pressed=${editor.isSelected(itemsPath)}
            @click=${() => editor.selectSchemaNode(itemsPath)}>
            <span class="structure-name">Items</span>
          </button>
          <span class="type-badge">${editor.getFieldType(items)}</span>
          ${editor.hasSchemaChildren(items) ? editor.renderTreeToggle(itemsPath) : nothing}
        </div>
        <div class="tree-children" ?hidden=${editor.isCollapsed(itemsPath)}>${renderer.renderSchemaChildren(items, itemsPath)}</div>
      </li>
    </ul>`;
  };

  const renderRootSettings = () => html`<div class="inspector-content">
    <div class="inspector-heading">
      <div><h3>Schema details</h3><p>Set the name and purpose of this schema.</p></div>
    </div>
    ${renderTextField({ label: 'Title', value: schema.title, path: ['title'], placeholder: 'e.g. Frequently asked questions' })}
    ${renderTextField({ label: 'Description', value: schema.description, path: ['description'], placeholder: 'What this schema is used for' })}
    ${isDocumentSchema ? renderTextField({
    label: 'Data title',
    value: contentSchema.title,
    path: [...contentPath, 'title'],
    placeholder: 'Label for the document data',
  }) : nothing}
    <div class="inspector-note">Select a field in the structure to edit its settings.</div>
  </div>`;

  const renderSelectedField = () => {
    const path = selectedPath ?? [];
    const field = editor.getSchemaNode(path);
    if (!field || path.length === 0) return renderRootSettings();

    const isProperty = path.at(-2) === 'properties';
    const parentPath = isProperty ? path.slice(0, -2) : [];
    const key = isProperty ? path.at(-1) : undefined;
    const required = isProperty && (editor.getSchemaNode(parentPath)?.required ?? []).includes(key);
    const fieldType = field.$ref ? 'reference' : (field.type ?? 'string');
    const heading = isProperty ? (field.title || key) : 'Array items';

    return html`<div class="inspector-content">
      <div class="inspector-heading">
        <div><h3>${heading}</h3></div>
      </div>
      ${isProperty ? html`<sl-input id=${getControlId([...parentPath, 'properties', key, 'key'])}
        name=${getControlId([...parentPath, 'properties', key, 'key'])} label="Property key" .value=${key}
        @change=${(event) => editor.renameProperty(parentPath, key, event.target.value)}></sl-input>` : nothing}
      ${renderSelectField({
    label: 'Type',
    value: fieldType,
    path: [...path, 'type'],
    onChange: (type) => editor.changeFieldType(path, type),
    options: [
      ['string', 'Text'],
      ['number', 'Number'],
      ['integer', 'Whole number'],
      ['boolean', 'Yes / no'],
      ['object', 'Group'],
      ['array', 'List'],
      ['reference', 'Reference'],
    ],
  })}
      ${isProperty ? html`<sl-checkbox name=${getControlId([...parentPath, 'properties', key, 'required'])}
        .checked=${required}
        @change=${(event) => editor.setRequired(parentPath, key, event.target.checked)}>Required</sl-checkbox>` : nothing}
      ${renderTextField({ label: 'Label', value: field.title, path: [...path, 'title'], placeholder: 'Shown to authors' })}
      ${renderTextField({ label: 'Description', value: field.description, path: [...path, 'description'], placeholder: 'Help text for this field' })}
      <sl-checkbox name=${getControlId([...path, 'readOnly'])} .checked=${!!field.readOnly}
        @change=${(event) => editor.setSchemaValue([...path, 'readOnly'], event.target.checked || undefined)}>Read only</sl-checkbox>
      ${fieldType === 'reference' ? html`
        ${renderTextField({ label: 'Schema reference', value: field.$ref, path: [...path, '$ref'], placeholder: '#/$defs/Address or shared schema URL' })}
      ` : nothing}
      <details class="advanced-settings">
        <summary>Default and validation</summary>
        ${field.default !== undefined ? html`<sl-input id=${getControlId([...path, 'default'])}
          name=${getControlId([...path, 'default'])} label="Default value (JSON)"
          .value=${JSON.stringify(field.default)} @change=${(event) => {
    try {
      editor.setSchemaValue([...path, 'default'], JSON.parse(event.target.value));
    } catch {
      setSchemaError({ message: 'Default value must be valid JSON.' });
    }
  }}></sl-input>` : html`<sl-button class="primary outline text-action" @click=${() => editor.setSchemaValue([...path, 'default'], '')}>Add default value</sl-button>`}
        ${fieldType === 'string' ? html`
          <div class="settings-grid">
            ${renderSelectField({ label: 'Format', value: field.format, path: [...path, 'format'], options: [['', 'Plain text'], ['date', 'Date'], ['time', 'Time'], ['date-time', 'Date and time']] })}
            ${renderSelectField({ label: 'Text style', value: field['x-semantic-type'], path: [...path, 'x-semantic-type'], options: [['', 'Standard'], ['long-text', 'Long text'], ['rich-text', 'Rich text']] })}
            ${renderTextField({ label: 'Minimum length', value: field.minLength, path: [...path, 'minLength'], type: 'number' })}
            ${renderTextField({ label: 'Maximum length', value: field.maxLength, path: [...path, 'maxLength'], type: 'number' })}
            ${renderTextField({ label: 'Pattern', value: field.pattern, path: [...path, 'pattern'], placeholder: 'Regular expression' })}
          </div>
          ${renderEnumField(field, path)}
        ` : nothing}
        ${fieldType === 'number' || fieldType === 'integer' ? html`<div class="settings-grid">
          ${renderTextField({ label: 'Minimum', value: field.minimum, path: [...path, 'minimum'], type: 'number' })}
          ${renderTextField({ label: 'Maximum', value: field.maximum, path: [...path, 'maximum'], type: 'number' })}
        </div>` : nothing}
        ${fieldType === 'array' ? html`<div class="settings-grid">
          ${renderTextField({ label: 'Minimum items', value: field.minItems, path: [...path, 'minItems'], type: 'number' })}
          ${renderTextField({ label: 'Maximum items', value: field.maxItems, path: [...path, 'maxItems'], type: 'number' })}
        </div>` : nothing}
      </details>
      ${isProperty ? html`<sl-button class="negative outline delete-field-action" @click=${() => editor.removeProperty(parentPath, key)}>Remove field</sl-button>` : nothing}
    </div>`;
  };

  return html`<section class="schema-builder" aria-label="Visual schema editor">
    <div class="builder-panel structure-panel">
      <div class="panel-heading"><div><h2>Data fields</h2><p>Organize the fields authors will edit.</p></div></div>
      ${contentSchema.type === 'array'
    ? renderer.renderSchemaChildren(contentSchema, contentPath)
    : renderer.renderProperties(contentSchema, contentPath)}
    </div>
    <div class="builder-panel inspector-panel">
      ${renderSelectedField()}
    </div>
  </section>`;
}
