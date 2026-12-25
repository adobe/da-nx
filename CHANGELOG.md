## [1.86.1](https://github.com/adobe/da-nx/compare/v1.86.0...v1.86.1) (2026-12-25)


### Bug Fixes

* **quick-edit:** select and drop on the right copy of a fragment ([#1198](https://github.com/adobe/da-nx/issues/1198)) ([51a278a](https://github.com/adobe/da-nx/commit/51a278a04f6cc1f595380917844492897befbd67))

# [1.86.0](https://github.com/adobe/da-nx/compare/v1.85.5...v1.86.0) (2026-12-24)


### Bug Fixes

* **quick-edit:** keep fragment order, scoped reloads and scroll anchor stable ([04d5317](https://github.com/adobe/da-nx/commit/04d53171edfe354ffa6b3f1dca485e285b3e34ff))
* **quick-edit:** mark a commented fragment link on its fragment ([4d2a864](https://github.com/adobe/da-nx/commit/4d2a864888c2ca5da3f63b546c1306384309d9ed))
* **quick-edit:** mark comments inside a fragment link ([fd402d6](https://github.com/adobe/da-nx/commit/fd402d634fdeb761c735c06cc858426c1d318472))
* **quick-edit:** one scroll anchor per fragment and only link-only paragraphs as fragments ([5207db8](https://github.com/adobe/da-nx/commit/5207db8a5a4c9a7cab70025b7fbada5e33ddbb2d))


### Features

* **quick-edit:** outline and select fragments in layout mode ([f91c69a](https://github.com/adobe/da-nx/commit/f91c69af152d51e46335282f0339abc765020ccb))

## [1.85.5](https://github.com/adobe/da-nx/compare/v1.85.4...v1.85.5) (2026-12-23)


### Bug Fixes

* **media-library:** keep the library open when an image check is slow ([#1197](https://github.com/adobe/da-nx/issues/1197)) ([b5bf830](https://github.com/adobe/da-nx/commit/b5bf8306007d84d9aeeb4a23ae4c1bef61cb41c6))

## [1.85.4](https://github.com/adobe/da-nx/compare/v1.85.3...v1.85.4) (2026-12-23)


### Bug Fixes

* **media-library:** correct linked file references, site switching and blocked preview checks ([#1189](https://github.com/adobe/da-nx/issues/1189)) ([78a57ba](https://github.com/adobe/da-nx/commit/78a57bae8d6177c813946c0f6d41f0b591fc70ea)), closes [#1184](https://github.com/adobe/da-nx/issues/1184) [#1185](https://github.com/adobe/da-nx/issues/1185)

## [1.85.3](https://github.com/adobe/da-nx/compare/v1.85.2...v1.85.3) (2026-12-23)


### Bug Fixes

* **quick-edit:** start on standalone previews ([#1171](https://github.com/adobe/da-nx/issues/1171)) ([0417285](https://github.com/adobe/da-nx/commit/04172856c7a4a061764b594aa4d16c543276852a))

## [1.85.2](https://github.com/adobe/da-nx/compare/v1.85.1...v1.85.2) (2026-12-22)


### Bug Fixes

* **media-library:** support hlx6 sites ([#944](https://github.com/adobe/da-nx/issues/944)) ([6d36e49](https://github.com/adobe/da-nx/commit/6d36e497553e2b4d5531e163697148a7d3038d9e))

## [1.85.1](https://github.com/adobe/da-nx/compare/v1.85.0...v1.85.1) (2026-12-22)


### Bug Fixes

* **loc:** detect fragments linked by relative paths ([#1144](https://github.com/adobe/da-nx/issues/1144)) ([d9c85b8](https://github.com/adobe/da-nx/commit/d9c85b802cc4f112f1dcc95481c8aead9211f0e7))
* **loc:** explain why a dependent language is still waiting ([#996](https://github.com/adobe/da-nx/issues/996)) ([9701880](https://github.com/adobe/da-nx/commit/97018803fd8467bf91ed85f8c964b13c65a51162))
* **loc:** name globallink json sheet uploads as html ([#1001](https://github.com/adobe/da-nx/issues/1001)) ([0e9dbc6](https://github.com/adobe/da-nx/commit/0e9dbc6107da7dc4ae49b0643ef301b96fe94d95))

# [1.85.0](https://github.com/adobe/da-nx/compare/v1.84.0...v1.85.0) (2026-12-22)


### Features

* **quick-edit:** report and follow split view scrolling ([#1178](https://github.com/adobe/da-nx/issues/1178)) ([447ab4e](https://github.com/adobe/da-nx/commit/447ab4e15d838496be3302cbccdcd67333aa196a))

# [1.84.0](https://github.com/adobe/da-nx/compare/v1.83.1...v1.84.0) (2026-12-22)


### Features

* send the user's IMS org to fullscreen apps in the SDK handshake ([#1136](https://github.com/adobe/da-nx/issues/1136)) ([b5222b4](https://github.com/adobe/da-nx/commit/b5222b4820476d9dcee25ccf0bfafeb48ae22563)), closes [adobe/da-live#1850](https://github.com/adobe/da-live/issues/1850)

## [1.83.1](https://github.com/adobe/da-nx/compare/v1.83.0...v1.83.1) (2026-12-22)


### Bug Fixes

* **quick-edit:** open pages on Helix 6 sites ([#1080](https://github.com/adobe/da-nx/issues/1080)) ([8b02cad](https://github.com/adobe/da-nx/commit/8b02cad226216a4ddd65770c18005fb734f2cd1e))

# [1.83.0](https://github.com/adobe/da-nx/compare/v1.82.13...v1.83.0) (2026-12-18)


### Features

* **media-library:** add list view and sortable results ([#1149](https://github.com/adobe/da-nx/issues/1149)) ([027deb1](https://github.com/adobe/da-nx/commit/027deb1fa145ff7e732a69fd278c23939a0d4a7f))

## [1.82.13](https://github.com/adobe/da-nx/compare/v1.82.12...v1.82.13) (2026-12-18)


### Bug Fixes

* **api:** clean file names for hlx6 media uploads ([#1173](https://github.com/adobe/da-nx/issues/1173)) ([0d74f8b](https://github.com/adobe/da-nx/commit/0d74f8b56c5553928e6fb599463bb6f595602d10))
* **popover:** keep Escape and picker close inside parent dialogs ([a76306c](https://github.com/adobe/da-nx/commit/a76306c752292dc42e2484c7a4ebe76533024419))

## [1.82.12](https://github.com/adobe/da-nx/compare/v1.82.11...v1.82.12) (2026-12-17)


### Bug Fixes

* **loc:** keep earlier helix 6 image translations on overwrite and merge ([#1115](https://github.com/adobe/da-nx/issues/1115)) ([b4f0e19](https://github.com/adobe/da-nx/commit/b4f0e1903c42133707b9a0d3cb44b40286afc8ee))

## [1.82.11](https://github.com/adobe/da-nx/compare/v1.82.10...v1.82.11) (2026-12-17)


### Bug Fixes

* **loc:** use the source bus on Helix 6 sites ([#1082](https://github.com/adobe/da-nx/issues/1082)) ([0b47b24](https://github.com/adobe/da-nx/commit/0b47b24d10d13921b62f3d9a78ccaeaea87fd1d3))

## [1.82.10](https://github.com/adobe/da-nx/compare/v1.82.9...v1.82.10) (2026-12-17)


### Bug Fixes

* **chat-ao:** show a notice when an MCP server can't sign in ([#1165](https://github.com/adobe/da-nx/issues/1165)) ([66e77d9](https://github.com/adobe/da-nx/commit/66e77d9798c1c4398e113cac8e0a90c1815cbfea)), closes [Adobe-AEM-Sites/aem-sites-claudebridge#573](https://github.com/Adobe-AEM-Sites/aem-sites-claudebridge/issues/573)

## [1.82.9](https://github.com/adobe/da-nx/compare/v1.82.8...v1.82.9) (2026-12-16)


### Bug Fixes

* **quick-edit:** retry opening a document after an exception ([#1075](https://github.com/adobe/da-nx/issues/1075)) ([5ddbbb0](https://github.com/adobe/da-nx/commit/5ddbbb0779c94298f0bf6cdb851fd22f981e5131))

## [1.82.8](https://github.com/adobe/da-nx/compare/v1.82.7...v1.82.8) (2026-12-16)


### Bug Fixes

* **rate-limit:** retry only on HTTP 429 ([#1142](https://github.com/adobe/da-nx/issues/1142)) ([4a70ca3](https://github.com/adobe/da-nx/commit/4a70ca33b92e05b9337eb668dcdd158f334f90f7))

## [1.82.7](https://github.com/adobe/da-nx/compare/v1.82.6...v1.82.7) (2026-12-16)


### Bug Fixes

* expose config permissions from the shared config cache ([#1156](https://github.com/adobe/da-nx/issues/1156)) ([12056f0](https://github.com/adobe/da-nx/commit/12056f0c13babf586661f98f270fa65b101ec5ce))

## [1.82.6](https://github.com/adobe/da-nx/compare/v1.82.5...v1.82.6) (2026-12-16)


### Bug Fixes

* **chat-ao:** hide shadowed site skills from the / menu ([#1153](https://github.com/adobe/da-nx/issues/1153)) ([0d7183f](https://github.com/adobe/da-nx/commit/0d7183f50e064bdeb5836b9ca09fed79816d23a3))

## [1.82.5](https://github.com/adobe/da-nx/compare/v1.82.4...v1.82.5) (2026-12-16)


### Bug Fixes

* **bulk:** batch requests and send version and index to helix 6 ([#1150](https://github.com/adobe/da-nx/issues/1150)) ([2fb47be](https://github.com/adobe/da-nx/commit/2fb47be4ea63392097db5e39cdd5a8616cfcfed3))

## [1.82.4](https://github.com/adobe/da-nx/compare/v1.82.3...v1.82.4) (2026-12-16)


### Bug Fixes

* **converters:** keep image src relative when stripping the size hash ([#1143](https://github.com/adobe/da-nx/issues/1143)) ([8d5428a](https://github.com/adobe/da-nx/commit/8d5428ac1581391b1281619a6c86f8cfbf534a5a)), closes [#width](https://github.com/adobe/da-nx/issues/width) [#width](https://github.com/adobe/da-nx/issues/width)

## [1.82.3](https://github.com/adobe/da-nx/compare/v1.82.2...v1.82.3) (2026-12-16)


### Bug Fixes

* **snapshot-admin:** pace helix 6 fragment reads and list the pages a scan can't read ([#1114](https://github.com/adobe/da-nx/issues/1114)) ([0d68948](https://github.com/adobe/da-nx/commit/0d689488701eb993fa12c26a98a3c18d42a6a219))

## [1.82.2](https://github.com/adobe/da-nx/compare/v1.82.1...v1.82.2) (2026-12-16)


### Bug Fixes

* **chat:** route users without an IMS org to da-agent, not CMA ([#1152](https://github.com/adobe/da-nx/issues/1152)) ([a4f4859](https://github.com/adobe/da-nx/commit/a4f48599ce9c2330d90e6c9c942d282e29815415)), closes [#1121](https://github.com/adobe/da-nx/issues/1121) [#89](https://github.com/adobe/da-nx/issues/89)

## [1.82.1](https://github.com/adobe/da-nx/compare/v1.82.0...v1.82.1) (2026-12-16)


### Bug Fixes

* **quick-edit:** show the status code on preview errors ([#1073](https://github.com/adobe/da-nx/issues/1073)) ([7522022](https://github.com/adobe/da-nx/commit/7522022c500ddfd2683a41b70c4058085547b9f2))

# [1.82.0](https://github.com/adobe/da-nx/compare/v1.81.3...v1.82.0) (2026-12-16)


### Features

* **api:** let callers pass their own fetch to daFetch, source and versions ([#1145](https://github.com/adobe/da-nx/issues/1145)) ([9fcecde](https://github.com/adobe/da-nx/commit/9fcecde21e749a73e73789fa0dbb903cbce3f8f4))

## [1.81.3](https://github.com/adobe/da-nx/compare/v1.81.2...v1.81.3) (2026-12-16)


### Bug Fixes

* **chat-ao:** scope the CMA resume pointer to the signed-in user ([#1151](https://github.com/adobe/da-nx/issues/1151)) ([65411ac](https://github.com/adobe/da-nx/commit/65411acb5bc67a502deb6f48666550f9c10d4194))

## [1.81.2](https://github.com/adobe/da-nx/compare/v1.81.1...v1.81.2) (2026-12-16)


### Bug Fixes

* **snapshot-admin:** give a new snapshot the org and site of its list ([#1118](https://github.com/adobe/da-nx/issues/1118)) ([2546fac](https://github.com/adobe/da-nx/commit/2546fac6dae24fc3b4afb94ecaadb1f792a0dc98))

## [1.81.1](https://github.com/adobe/da-nx/compare/v1.81.0...v1.81.1) (2026-12-16)


### Bug Fixes

* update RUM loader ([#1147](https://github.com/adobe/da-nx/issues/1147)) ([11cbbdc](https://github.com/adobe/da-nx/commit/11cbbdc5a73ecba022d11c06adce193373742991))

# [1.81.0](https://github.com/adobe/da-nx/compare/v1.80.3...v1.81.0) (2026-12-15)


### Features

* **chat:** set CMA for every site unless ew.coworker is "true" ([#1121](https://github.com/adobe/da-nx/issues/1121)) ([ca25985](https://github.com/adobe/da-nx/commit/ca2598598f37941f8ae08292db5416e4bb8deb02))

## [1.80.3](https://github.com/adobe/da-nx/compare/v1.80.2...v1.80.3) (2026-12-14)


### Bug Fixes

* **api:** map avif and webp mime types ([#1139](https://github.com/adobe/da-nx/issues/1139)) ([34023e5](https://github.com/adobe/da-nx/commit/34023e5b5eea826021b351766d18788b8a7c3690))

## [1.80.2](https://github.com/adobe/da-nx/compare/v1.80.1...v1.80.2) (2026-12-14)


### Bug Fixes

* **dialog:** prevent inherited heading tooltips ([2f8f34f](https://github.com/adobe/da-nx/commit/2f8f34fdb0bcc1b6203f479d0b18c9e64b529f55))

## [1.80.1](https://github.com/adobe/da-nx/compare/v1.80.0...v1.80.1) (2026-12-14)


### Bug Fixes

* **api:** skip the helix 6 check for org-level .da paths ([#1072](https://github.com/adobe/da-nx/issues/1072)) ([5b875e7](https://github.com/adobe/da-nx/commit/5b875e704aae62861d7ad9384df2963839e35220))

# [1.80.0](https://github.com/adobe/da-nx/compare/v1.79.0...v1.80.0) (2026-12-11)


### Features

* **loc:** list translated pages on complete view ([#1134](https://github.com/adobe/da-nx/issues/1134)) ([fc90588](https://github.com/adobe/da-nx/commit/fc9058852775260b2253da5b890482840a37368a))

# [1.79.0](https://github.com/adobe/da-nx/compare/v1.78.1...v1.79.0) (2026-12-11)


### Features

* **marketplace:** show by adobe badge on cards and details page ([#1132](https://github.com/adobe/da-nx/issues/1132)) ([a8637bd](https://github.com/adobe/da-nx/commit/a8637bde417b1eb21d8c4a3e53d5a5b26c40b6ad))

## [1.78.1](https://github.com/adobe/da-nx/compare/v1.78.0...v1.78.1) (2026-12-11)


### Bug Fixes

* **shell:** validate app host and pin IMS token postMessage origin ([#1126](https://github.com/adobe/da-nx/issues/1126)) ([dea062c](https://github.com/adobe/da-nx/commit/dea062cd9bbfae14ea23b31b003b6feaee8603b3)), closes [#1127](https://github.com/adobe/da-nx/issues/1127)

# [1.78.0](https://github.com/adobe/da-nx/compare/v1.77.0...v1.78.0) (2026-12-11)


### Features

* show task update in chat ([#1089](https://github.com/adobe/da-nx/issues/1089)) ([2c8ab83](https://github.com/adobe/da-nx/commit/2c8ab83c8547d765f45761c67ea29e8e20778a5b))

# [1.77.0](https://github.com/adobe/da-nx/compare/v1.76.3...v1.77.0) (2026-12-11)


### Bug Fixes

* **media-library:** use standard preview hosts for media ([#1128](https://github.com/adobe/da-nx/issues/1128)) ([b990501](https://github.com/adobe/da-nx/commit/b9905019a26639dd7055f9bf719e8d9047b978fa))


### Features

* **aem-assets:** add formatExternalBrief for content advisor recommendations ([#882](https://github.com/adobe/da-nx/issues/882)) ([087662a](https://github.com/adobe/da-nx/commit/087662a99c88465f47500d18faddffb08538edfd))

## [1.76.3](https://github.com/adobe/da-nx/compare/v1.76.2...v1.76.3) (2026-12-10)


### Bug Fixes

* **chat:** align copy suggestion with popup content ([6b0271f](https://github.com/adobe/da-nx/commit/6b0271f709bcb07fb8d4b1b0d93a2f118c005928))
* **chat:** use shared buttons in page evaluation card and add dialog close button ([f8c6309](https://github.com/adobe/da-nx/commit/f8c630909447ef14c10dff2cf65e0c59c569c995)), closes [#860](https://github.com/adobe/da-nx/issues/860)

## [1.76.2](https://github.com/adobe/da-nx/compare/v1.76.1...v1.76.2) (2026-12-10)


### Bug Fixes

* **nx2:** preview and publish Helix 6 structured content as JSON ([#1100](https://github.com/adobe/da-nx/issues/1100)) ([8be3b58](https://github.com/adobe/da-nx/commit/8be3b58067e0972edcb0dce4c94b4f65f6853c21))

## [1.76.1](https://github.com/adobe/da-nx/compare/v1.76.0...v1.76.1) (2026-12-10)


### Bug Fixes

* replace dot with badge on whats new ([#1123](https://github.com/adobe/da-nx/issues/1123)) ([8f5d752](https://github.com/adobe/da-nx/commit/8f5d7520bd2040870bfabf0408c20d2c512217a1))

# [1.76.0](https://github.com/adobe/da-nx/compare/v1.75.1...v1.76.0) (2026-12-10)


### Features

* expand feedback into a help and feedback menu ([#1056](https://github.com/adobe/da-nx/issues/1056)) ([203ea3f](https://github.com/adobe/da-nx/commit/203ea3f30f6c341d558c6159afe4839e67738ab7))

## [1.75.1](https://github.com/adobe/da-nx/compare/v1.75.0...v1.75.1) (2026-12-09)


### Bug Fixes

* **api:** delete a helix 6 site root without a double slash ([#1117](https://github.com/adobe/da-nx/issues/1117)) ([72582ad](https://github.com/adobe/da-nx/commit/72582ad9ab0879246ba2d3ce6bf370568bc0c570))

# [1.75.0](https://github.com/adobe/da-nx/compare/v1.74.0...v1.75.0) (2026-12-09)


### Features

* **sdk:** compare explicit DA source paths ([e1415c0](https://github.com/adobe/da-nx/commit/e1415c0683776632be438e50bdef1d6010ab6916))

# [1.74.0](https://github.com/adobe/da-nx/compare/v1.73.3...v1.74.0) (2026-12-09)


### Features

* support aem.assets.disableLocalUpload for AEM Assets only sites ([#1105](https://github.com/adobe/da-nx/issues/1105)) ([689c8ba](https://github.com/adobe/da-nx/commit/689c8ba17a04b254c33b9f909801297ba44cc29e)), closes [adobe/da-live#1395](https://github.com/adobe/da-live/issues/1395)

## [1.73.3](https://github.com/adobe/da-nx/compare/v1.73.2...v1.73.3) (2026-12-09)


### Bug Fixes

* pace helix 6 source requests per site and report failed lists in the nx2 tree crawl ([#1106](https://github.com/adobe/da-nx/issues/1106)) ([00d7c84](https://github.com/adobe/da-nx/commit/00d7c84e76755c658d31c674ac2fe2fcfd746418))

## [1.73.2](https://github.com/adobe/da-nx/compare/v1.73.1...v1.73.2) (2026-12-09)


### Bug Fixes

* **shell:** handle setHash from fullscreen apps ([aaa1bb5](https://github.com/adobe/da-nx/commit/aaa1bb5aca550b39e4728b6482e80bf587d78317))

## [1.73.1](https://github.com/adobe/da-nx/compare/v1.73.0...v1.73.1) (2026-12-08)


### Bug Fixes

* **loc:** use Smartling file status instead of job percentComplete ([#809](https://github.com/adobe/da-nx/issues/809)) ([d659f59](https://github.com/adobe/da-nx/commit/d659f59142801ec9b222c8f8ce82c3823fe40cf2))

# [1.73.0](https://github.com/adobe/da-nx/compare/v1.72.1...v1.73.0) (2026-12-08)


### Features

* **loc:** add per-job Smartling project, auto-authorize, and workflow selection ([#766](https://github.com/adobe/da-nx/issues/766)) ([85248b7](https://github.com/adobe/da-nx/commit/85248b79b765a72844da80de77044fb4b7dd04a1)), closes [adobe/da-nx#765](https://github.com/adobe/da-nx/issues/765) [adobe/da-nx#764](https://github.com/adobe/da-nx/issues/764) [adobe/da-nx#763](https://github.com/adobe/da-nx/issues/763)

## [1.72.1](https://github.com/adobe/da-nx/compare/v1.72.0...v1.72.1) (2026-12-08)


### Bug Fixes

* **media-library:** correct references, preview access, and source names ([#1104](https://github.com/adobe/da-nx/issues/1104)) ([d586a6c](https://github.com/adobe/da-nx/commit/d586a6ce78981f8f32005d9349a1d56cabc2e4b2))

# [1.72.0](https://github.com/adobe/da-nx/compare/v1.71.0...v1.72.0) (2026-12-08)


### Features

* support per-pill content slots ([#1090](https://github.com/adobe/da-nx/issues/1090)) ([ecacce2](https://github.com/adobe/da-nx/commit/ecacce26a6cf4bf54d5fd9e51d627d99a4c66711))

# [1.71.0](https://github.com/adobe/da-nx/compare/v1.70.0...v1.71.0) (2026-12-08)


### Features

* **marketplace:** show github readme on extension details page ([#1086](https://github.com/adobe/da-nx/issues/1086)) ([f162a28](https://github.com/adobe/da-nx/commit/f162a288d1ad7520ab1cc14c4b9829526f38a513))

# [1.70.0](https://github.com/adobe/da-nx/compare/v1.69.1...v1.70.0) (2026-12-07)


### Bug Fixes

* **dialog:** keep focus rings visible inside the dialog body ([de7e6e7](https://github.com/adobe/da-nx/commit/de7e6e76ff1b81b97cb421785f772867003f3bc1)), closes [adobe/da-live#1779](https://github.com/adobe/da-live/issues/1779)
* **dialog:** limit body gutter to the panel padding ([a79c5eb](https://github.com/adobe/da-nx/commit/a79c5ebc1914f4064622998d9a6a2e8b4f49f884))


### Features

* **utils:** add a shared editor.path matcher ([#1099](https://github.com/adobe/da-nx/issues/1099)) ([fa41548](https://github.com/adobe/da-nx/commit/fa41548de11883b3fb674ad1df3bbb03c3190434))

## [1.69.1](https://github.com/adobe/da-nx/compare/v1.69.0...v1.69.1) (2026-12-02)


### Bug Fixes

* **deps:** bump @adobe/da-sc-sdk to 0.8.0 ([#1094](https://github.com/adobe/da-nx/issues/1094)) ([1764c91](https://github.com/adobe/da-nx/commit/1764c91982e5771675c803095ad4b81c802f56b7))

# [1.69.0](https://github.com/adobe/da-nx/compare/v1.68.16...v1.69.0) (2026-12-02)


### Features

* **loc:** add Translated connector ([#877](https://github.com/adobe/da-nx/issues/877)) ([8b1807f](https://github.com/adobe/da-nx/commit/8b1807fddbaaa10e5ab9e998ef87df444a92ee64))

## [1.68.16](https://github.com/adobe/da-nx/compare/v1.68.15...v1.68.16) (2026-12-02)


### Bug Fixes

* **quick-edit:** read compat functions from daQuickEditCompat instead of reloading ([2518262](https://github.com/adobe/da-nx/commit/251826231efa58d179ed052ce4572c0794813eab))
* **quick-edit:** request compat snippet for sites without exported decorators ([daa1e66](https://github.com/adobe/da-nx/commit/daa1e66eeb27bc713909977c634d9ad79407ab71))

## [1.68.15](https://github.com/adobe/da-nx/compare/v1.68.14...v1.68.15) (2026-12-01)


### Bug Fixes

* use access check for coworker ([#1064](https://github.com/adobe/da-nx/issues/1064)) ([aca5601](https://github.com/adobe/da-nx/commit/aca56013b0bf11e59aa0ee01b400f46321d2b021))

## [1.68.14](https://github.com/adobe/da-nx/compare/v1.68.13...v1.68.14) (2026-11-30)


### Bug Fixes

* **config:** load DA org config for hlx6 sites ([#1065](https://github.com/adobe/da-nx/issues/1065)) ([e576ec9](https://github.com/adobe/da-nx/commit/e576ec96c75053344f1338eef85ff06c53007d85))

## [1.68.13](https://github.com/adobe/da-nx/compare/v1.68.12...v1.68.13) (2026-11-30)


### Bug Fixes

* responsive card container ([#1081](https://github.com/adobe/da-nx/issues/1081)) ([2764467](https://github.com/adobe/da-nx/commit/27644670bf5c26bd10738ad9f360d1173c7e8f02))

## [1.68.12](https://github.com/adobe/da-nx/compare/v1.68.11...v1.68.12) (2026-11-30)


### Bug Fixes

* name the evaluated page in preflight suggestion prompts ([#1040](https://github.com/adobe/da-nx/issues/1040)) ([d4e4c8f](https://github.com/adobe/da-nx/commit/d4e4c8fe371d2a2ef9f1b5b406f5b83ad949d98b))

## [1.68.11](https://github.com/adobe/da-nx/compare/v1.68.10...v1.68.11) (2026-11-30)


### Bug Fixes

* **quick-edit:** support lib-franklin.js projects ([fd913ef](https://github.com/adobe/da-nx/commit/fd913efd9ef2858c65e7f211fb60c7b5d738b7c9))

## [1.68.10](https://github.com/adobe/da-nx/compare/v1.68.9...v1.68.10) (2026-11-27)


### Bug Fixes

* extend cards block ([#1066](https://github.com/adobe/da-nx/issues/1066)) ([35f3495](https://github.com/adobe/da-nx/commit/35f349532fa57cca63e2692d7161801d9ebe8a42))

## [1.68.9](https://github.com/adobe/da-nx/compare/v1.68.8...v1.68.9) (2026-11-27)


### Bug Fixes

* **quick-edit:** import the page's own scripts.js and aem.js ([1945edf](https://github.com/adobe/da-nx/commit/1945edf54a339c41fd2447b7019bc75de4e612a2))

## [1.68.8](https://github.com/adobe/da-nx/compare/v1.68.7...v1.68.8) (2026-11-27)


### Bug Fixes

* **ew-actions:** refresh publish status after unpublish ([d3458ef](https://github.com/adobe/da-nx/commit/d3458ef8610da2b04caaed1bc21f76e8815a2032))

## [1.68.7](https://github.com/adobe/da-nx/compare/v1.68.6...v1.68.7) (2026-11-27)


### Bug Fixes

* **chat:** align approval disclosure icon and tighten spacing ([5bc9652](https://github.com/adobe/da-nx/commit/5bc9652ec414b5aa6566771b761b083f81f10ba2))
* **chat:** collapse approval arguments behind details ([0869134](https://github.com/adobe/da-nx/commit/0869134676d63fe890a59077b6eaab7d5dec517f))
* **chat:** correct approval chevron direction ([655ab9d](https://github.com/adobe/da-nx/commit/655ab9d32066e544109a9c5e27250d9394701b55))
* **chat:** preserve already formatted approval tool names ([db615cc](https://github.com/adobe/da-nx/commit/db615cc229e3dcf5d1dabbba0d29600cbc6eecff))
* **chat:** remove excess approval details whitespace ([69e7586](https://github.com/adobe/da-nx/commit/69e758687b0b248b6d5c8ca58f7b9103d4fdc2fa))
* **chat:** render tool approvals inline with structured details ([7b5c7cc](https://github.com/adobe/da-nx/commit/7b5c7cca0704b2d471caab80b7830bba8b8ec2d5))
* **chat:** show human-readable tool approval names ([a6c3d1a](https://github.com/adobe/da-nx/commit/a6c3d1ad62c2264ec6d8a188d0de6a5a7eb58944))

## [1.68.6](https://github.com/adobe/da-nx/compare/v1.68.5...v1.68.6) (2026-11-27)


### Bug Fixes

* **copy:** replace remaining user-facing DA references with EW ([26fd9fb](https://github.com/adobe/da-nx/commit/26fd9fbf446dacf2b6939fbb9078cbe723631c2d))
* **copy:** spell out Experience Workspace instead of EW ([6e4e2b6](https://github.com/adobe/da-nx/commit/6e4e2b644b91ee1de3ecd54049e6eede6052177a))
* **copy:** use EW in importer error and translation provider descriptions ([cb2f5f8](https://github.com/adobe/da-nx/commit/cb2f5f8df8e9849725c3d7db3ea0a5f521552c5f))
* **titles:** preserve content-authored page titles ([31c4a3e](https://github.com/adobe/da-nx/commit/31c4a3e47451e38f2ea405db568039022e257eda))
* **ui:** unify document titles as '<page> | Experience Workspace' ([0adf670](https://github.com/adobe/da-nx/commit/0adf67074a8fb2d4bfd3e15311806cd53b267475))

## [1.68.5](https://github.com/adobe/da-nx/compare/v1.68.4...v1.68.5) (2026-11-26)


### Bug Fixes

* **chat-ao:** don't mark empty page evaluation sections as expandable ([#1061](https://github.com/adobe/da-nx/issues/1061)) ([aaeaac0](https://github.com/adobe/da-nx/commit/aaeaac06b050057f05bda21db05792d623a1da4d))

## [1.68.4](https://github.com/adobe/da-nx/compare/v1.68.3...v1.68.4) (2026-11-26)


### Bug Fixes

* support separate logo and title in nav ([#1057](https://github.com/adobe/da-nx/issues/1057)) ([82168c3](https://github.com/adobe/da-nx/commit/82168c32e7e3f5de750fe25bf67b8fd1b6362487))

## [1.68.3](https://github.com/adobe/da-nx/compare/v1.68.2...v1.68.3) (2026-11-26)


### Bug Fixes

* **deps:** bump @adobe/da-sc-sdk to 0.6.1 ([#1060](https://github.com/adobe/da-nx/issues/1060)) ([fcc9fe2](https://github.com/adobe/da-nx/commit/fcc9fe223a1a6260cec3c357817147f4fe514131))

## [1.68.2](https://github.com/adobe/da-nx/compare/v1.68.1...v1.68.2) (2026-11-26)


### Bug Fixes

* **bulk:** route helix 6 preview and publish requests ([#1059](https://github.com/adobe/da-nx/issues/1059)) ([5477d85](https://github.com/adobe/da-nx/commit/5477d8544e04e96f2da321b35e8a44f81199ed8d))

## [1.68.1](https://github.com/adobe/da-nx/compare/v1.68.0...v1.68.1) (2026-11-25)


### Bug Fixes

* rollback access check for co ([#1058](https://github.com/adobe/da-nx/issues/1058)) ([045311e](https://github.com/adobe/da-nx/commit/045311ef6aea9580be5d734f67175eee2f19d73b))

# [1.68.0](https://github.com/adobe/da-nx/compare/v1.67.0...v1.68.0) (2026-11-25)


### Features

* **pills:** let hosts change the pill width cap via --nx-pill-max-width ([#1053](https://github.com/adobe/da-nx/issues/1053)) ([2ba66c8](https://github.com/adobe/da-nx/commit/2ba66c8b92b9539c11ec47e7819af8921999e77f))

# [1.67.0](https://github.com/adobe/da-nx/compare/v1.66.2...v1.67.0) (2026-11-25)


### Features

* introduce tooltips for sidenav items ([#1048](https://github.com/adobe/da-nx/issues/1048)) ([bfd76d7](https://github.com/adobe/da-nx/commit/bfd76d76d08734e01f4adfb690b7e17e7a6ee9b2))

## [1.66.2](https://github.com/adobe/da-nx/compare/v1.66.1...v1.66.2) (2026-11-25)


### Bug Fixes

* expose copy for complete assistant response ([#1051](https://github.com/adobe/da-nx/issues/1051)) ([e1a6a3b](https://github.com/adobe/da-nx/commit/e1a6a3b54ae64203293c0d7fc97f637b52ff44fb))

## [1.66.1](https://github.com/adobe/da-nx/compare/v1.66.0...v1.66.1) (2026-11-25)


### Bug Fixes

* **schema-editor:** hlx6 - list, save and delete schemas ([#936](https://github.com/adobe/da-nx/issues/936)) ([ec27644](https://github.com/adobe/da-nx/commit/ec2764498b6c16d5becc315bfd3927726b72ac82))

# [1.66.0](https://github.com/adobe/da-nx/compare/v1.65.0...v1.66.0) (2026-11-25)


### Features

* **marketplace:** new marketplace design and featured teaser block ([#953](https://github.com/adobe/da-nx/issues/953)) ([2515769](https://github.com/adobe/da-nx/commit/2515769db1dfda56f4300c84e393c3e67f12f59a))

# [1.65.0](https://github.com/adobe/da-nx/compare/v1.64.0...v1.65.0) (2026-11-24)


### Features

* introduce coworker access check ([#1038](https://github.com/adobe/da-nx/issues/1038)) ([bb8e8f4](https://github.com/adobe/da-nx/commit/bb8e8f4c1ae1cba30a184b73e9df31b2b9cf61f7))

# [1.64.0](https://github.com/adobe/da-nx/compare/v1.63.0...v1.64.0) (2026-11-24)


### Features

* introduce trailing item support for menu ([#1045](https://github.com/adobe/da-nx/issues/1045)) ([58a83f3](https://github.com/adobe/da-nx/commit/58a83f30914e97d05706d5a0a09918339cf39a9e))

# [1.63.0](https://github.com/adobe/da-nx/compare/v1.62.1...v1.63.0) (2026-11-24)


### Features

* introduce shared tooltip ([#1034](https://github.com/adobe/da-nx/issues/1034)) ([80a135c](https://github.com/adobe/da-nx/commit/80a135c340923f080214e08304df6adcf7c44309))

## [1.62.1](https://github.com/adobe/da-nx/compare/v1.62.0...v1.62.1) (2026-11-23)


### Bug Fixes

* **quick-edit:** scope comment marker styles so site button css cannot override them ([9f14741](https://github.com/adobe/da-nx/commit/9f147414b752ca84654e49631c21ba8fea6191d7))

# [1.62.0](https://github.com/adobe/da-nx/compare/v1.61.1...v1.62.0) (2026-11-20)


### Bug Fixes

* **snapshot:** allow clearing every url in a snapshot ([66bc37b](https://github.com/adobe/da-nx/commit/66bc37be3a3a4450f3f296765d5932c4c7f80edd))
* **snapshot:** keep page row sync and promote tooltips visible ([6b027c1](https://github.com/adobe/da-nx/commit/6b027c1f28ffdc182766580004a86ba5e5745517))
* **snapshot:** treat failed source checks as unknown and report job failures ([3c03208](https://github.com/adobe/da-nx/commit/3c03208278e68e17ee469f65e01fb3a91dc7696c))
* **snapshot:** use s2 arrow icons and handle copy and sdk errors ([cb762a3](https://github.com/adobe/da-nx/commit/cb762a3bdcef592e893a1d64dbd7d44df999cd98))


### Features

* **snapshot:** restyle admin to spectrum 2 and add public snapshot api ([12c70b5](https://github.com/adobe/da-nx/commit/12c70b57db6fb51477573f975f7b2e67da5f3835))

## [1.61.1](https://github.com/adobe/da-nx/compare/v1.61.0...v1.61.1) (2026-11-20)


### Bug Fixes

* preserve newlines in coworker user messages ([#1041](https://github.com/adobe/da-nx/issues/1041)) ([f6a7316](https://github.com/adobe/da-nx/commit/f6a731666dea831704ba8df6aae36a2e3f385927))

# [1.61.0](https://github.com/adobe/da-nx/compare/v1.60.0...v1.61.0) (2026-11-20)


### Features

* add deepL connector ([#746](https://github.com/adobe/da-nx/issues/746)) ([7181809](https://github.com/adobe/da-nx/commit/7181809a3abccdcb0463d6ccd398ca2ca80e6f7d))

# [1.60.0](https://github.com/adobe/da-nx/compare/v1.59.0...v1.60.0) (2026-11-20)


### Features

* move chat question card inline ([#1033](https://github.com/adobe/da-nx/issues/1033)) ([27108ee](https://github.com/adobe/da-nx/commit/27108ee2f84b3e90e50e6ce57e1d85b1e70cbb3f))

# [1.59.0](https://github.com/adobe/da-nx/compare/v1.58.1...v1.59.0) (2026-11-20)


### Features

* **siteselector:** expose selected site getter ([#1027](https://github.com/adobe/da-nx/issues/1027)) ([8d018f4](https://github.com/adobe/da-nx/commit/8d018f46f2d8ec639ad696e457ebcce6dd42a607))

## [1.58.1](https://github.com/adobe/da-nx/compare/v1.58.0...v1.58.1) (2026-11-19)


### Bug Fixes

* **loc:** correctly apply DNT content rules ([#733](https://github.com/adobe/da-nx/issues/733)) ([d962deb](https://github.com/adobe/da-nx/commit/d962deb81fcdc1f14f43101575408a97c3b0aca3))
* **loc:** show GlobalLink error details and record failed submissions ([#824](https://github.com/adobe/da-nx/issues/824)) ([eae84a0](https://github.com/adobe/da-nx/commit/eae84a0e913265451f37d0ed653cb4871d37af8d))

# [1.58.0](https://github.com/adobe/da-nx/compare/v1.57.2...v1.58.0) (2026-11-19)


### Features

* **cards:** rework of /app to the new "tools" ([#978](https://github.com/adobe/da-nx/issues/978)) ([dd67797](https://github.com/adobe/da-nx/commit/dd6779732cf84523b0b90c1ae2ca11ca16cfccb5)), closes [#E5F0FE](https://github.com/adobe/da-nx/issues/E5F0FE)

## [1.57.2](https://github.com/adobe/da-nx/compare/v1.57.1...v1.57.2) (2026-11-19)


### Bug Fixes

* **snapshot-admin:** keep panel busy through scheduling and rollback ([f4f9bed](https://github.com/adobe/da-nx/commit/f4f9bed956b9c6c07c931e8f7b19dafc494ae6c5))
* **snapshot-admin:** remove schedule on delete and surface scheduling errors ([83ed01d](https://github.com/adobe/da-nx/commit/83ed01d3fc2f8275a4ef447c3f730a6067bcc0d8))
* **snapshot-admin:** reset scheduler input and simplify delete message ([3928f47](https://github.com/adobe/da-nx/commit/3928f47f9aae3ea3bafaa606a8be0c954035295a))
* **versions:** include hlx6 audit history ([#1014](https://github.com/adobe/da-nx/issues/1014)) ([87d4b30](https://github.com/adobe/da-nx/commit/87d4b303d72b0069bcf41bb5c65ab4b447821f33)), closes [adobe/helix-api-service#550](https://github.com/adobe/helix-api-service/issues/550) [adobe/helix-api-service#556](https://github.com/adobe/helix-api-service/issues/556) [adobe/da-live#1450](https://github.com/adobe/da-live/issues/1450)

## [1.57.1](https://github.com/adobe/da-nx/compare/v1.57.0...v1.57.1) (2026-11-18)


### Bug Fixes

* **loc:** keep smart overwrite moves out of page-only content ([938ba40](https://github.com/adobe/da-nx/commit/938ba405a26725c3f8202d0e43f2844a7affdc1f))

# [1.57.0](https://github.com/adobe/da-nx/compare/v1.56.0...v1.57.0) (2026-11-18)


### Features

* **loc:** scope sheet translation exclusions by document path ([#987](https://github.com/adobe/da-nx/issues/987)) ([9b5be1d](https://github.com/adobe/da-nx/commit/9b5be1d2bc6cb5d8428178e2dedf087c8be3b890))

# [1.56.0](https://github.com/adobe/da-nx/compare/v1.55.0...v1.56.0) (2026-11-18)


### Bug Fixes

* **loc:** ignore recovered Trados task failures in status checks ([#1002](https://github.com/adobe/da-nx/issues/1002)) ([eae249e](https://github.com/adobe/da-nx/commit/eae249ec146a0833adfcde5c2e512b943cc05eba))


### Features

* **loc:** validate translate config at project start ([#955](https://github.com/adobe/da-nx/issues/955)) ([b46e3b3](https://github.com/adobe/da-nx/commit/b46e3b3472e1a76c2bd7470912f83f75c3f9e9aa))

# [1.55.0](https://github.com/adobe/da-nx/compare/v1.54.3...v1.55.0) (2026-11-18)


### Features

* **glaas:** integrate video caption localization and delivery tracking ([#1020](https://github.com/adobe/da-nx/issues/1020)) ([1bbe94c](https://github.com/adobe/da-nx/commit/1bbe94cf1989e9691bfa41fa0cd45213d5867a8a))

## [1.54.3](https://github.com/adobe/da-nx/compare/v1.54.2...v1.54.3) (2026-11-18)


### Bug Fixes

* **shell:** await target chat readiness before SDK init ([#977](https://github.com/adobe/da-nx/issues/977)) ([f709d11](https://github.com/adobe/da-nx/commit/f709d110a4670083427d6d1e131ecaed484dca78))

## [1.54.2](https://github.com/adobe/da-nx/compare/v1.54.1...v1.54.2) (2026-11-18)


### Bug Fixes

* **sdk:** retain pointer capture during extension drags ([e5489ca](https://github.com/adobe/da-nx/commit/e5489cac292ad210acbb50eaa2415716c0e51bf0))

## [1.54.1](https://github.com/adobe/da-nx/compare/v1.54.0...v1.54.1) (2026-11-18)


### Bug Fixes

* **toast:** display notifications above toolbar popovers ([4196d78](https://github.com/adobe/da-nx/commit/4196d78af06a538251200886252dbd246c5c9e94))
* **toast:** guard popover promotion in a helper ([032137a](https://github.com/adobe/da-nx/commit/032137a436b3b9f651ff484d3ac68bd33609f30d))

# [1.54.0](https://github.com/adobe/da-nx/compare/v1.53.1...v1.54.0) (2026-11-18)


### Features

* **loc:** flag uncertain smart overwrite merges for review ([f753335](https://github.com/adobe/da-nx/commit/f753335721ef7ddd105d3ab8b75a5a6b9bda2588))

## [1.53.1](https://github.com/adobe/da-nx/compare/v1.53.0...v1.53.1) (2026-11-17)


### Bug Fixes

* use theme-aware colors for send menu selection ([#986](https://github.com/adobe/da-nx/issues/986)) ([ed99f92](https://github.com/adobe/da-nx/commit/ed99f9243e8915198e86a1ed6e398d614295f13f))

# [1.53.0](https://github.com/adobe/da-nx/compare/v1.52.10...v1.53.0) (2026-11-16)


### Features

* **glaas:** add campaign brief metadata hand-off ([#1017](https://github.com/adobe/da-nx/issues/1017)) ([1876044](https://github.com/adobe/da-nx/commit/187604494945b99d37334bca254e8955d9c70867))

## [1.52.10](https://github.com/adobe/da-nx/compare/v1.52.9...v1.52.10) (2026-11-16)


### Bug Fixes

* **whatsnew:** add release notes link to dialog ([#1009](https://github.com/adobe/da-nx/issues/1009)) ([ce99f0c](https://github.com/adobe/da-nx/commit/ce99f0c74eb3a8cca6f4b951b14348d161b69718))

## [1.52.9](https://github.com/adobe/da-nx/compare/v1.52.8...v1.52.9) (2026-11-16)


### Bug Fixes

* skip legacy org config for hlx6 sites ([#990](https://github.com/adobe/da-nx/issues/990)) ([f791116](https://github.com/adobe/da-nx/commit/f791116aae545d12578679f351e5cd7e9dadedd8)), closes [adobe/da-live#1446](https://github.com/adobe/da-live/issues/1446)

## [1.52.8](https://github.com/adobe/da-nx/compare/v1.52.7...v1.52.8) (2026-11-16)


### Bug Fixes

* **shell:** render untrusted app details as text ([e69b9a4](https://github.com/adobe/da-nx/commit/e69b9a465ed03182996deec938182c9aaa017d89))

## [1.52.7](https://github.com/adobe/da-nx/compare/v1.52.6...v1.52.7) (2026-11-16)


### Bug Fixes

* siteselector add redicts to start directly ([#982](https://github.com/adobe/da-nx/issues/982)) ([f5cce16](https://github.com/adobe/da-nx/commit/f5cce169b3bc97be961628918ed93e19fe2ff1cf))

## [1.52.6](https://github.com/adobe/da-nx/compare/v1.52.5...v1.52.6) (2026-11-16)


### Bug Fixes

* **quick-edit:** keep a toolbar-queued mark when focus returns to the editor ([eabb189](https://github.com/adobe/da-nx/commit/eabb189ab8c9583375ca04f9d02b08f652a0f30d))
* **quick-edit:** relay the toolbar shortcut and restore editor focus ([02cbeca](https://github.com/adobe/da-nx/commit/02cbecac644b23b10db183242d670446897ca618))

## [1.52.5](https://github.com/adobe/da-nx/compare/v1.52.4...v1.52.5) (2026-11-13)


### Bug Fixes

* **segmented-btn:** keep focus outline above neighbouring segments ([271ff37](https://github.com/adobe/da-nx/commit/271ff37882c92bb478051e9cc909d2f897a9396f))
* **segmented-btn:** show visible keyboard focus ([d11e7e4](https://github.com/adobe/da-nx/commit/d11e7e4ff77bd25ac8e52dad073a4c6099002dd4))

## [1.52.4](https://github.com/adobe/da-nx/compare/v1.52.3...v1.52.4) (2026-11-13)


### Bug Fixes

* **deps:** update adobe fixes ([#999](https://github.com/adobe/da-nx/issues/999)) ([7209414](https://github.com/adobe/da-nx/commit/72094144c7353a396fcb8e29a3c7a1b70f7c95ce))

## [1.52.3](https://github.com/adobe/da-nx/compare/v1.52.2...v1.52.3) (2026-11-13)


### Bug Fixes

* **snapshot-admin:** make launch section and actions keyboard accessible ([7abed52](https://github.com/adobe/da-nx/commit/7abed523a0843c6cb287cb8a1e13da1b5f1d1b0d)), closes [adobe/da-live#1539](https://github.com/adobe/da-live/issues/1539)

## [1.52.2](https://github.com/adobe/da-nx/compare/v1.52.1...v1.52.2) (2026-11-12)


### Bug Fixes

* **rollout:** name include/exclude toggles and expose state ([73138fa](https://github.com/adobe/da-nx/commit/73138fa692f2d8f8ec26ce459307b9ad6befb381))

## [1.52.1](https://github.com/adobe/da-nx/compare/v1.52.0...v1.52.1) (2026-11-12)


### Bug Fixes

* **chat-ao:** wait for session readiness before auto-send ([fddddbc](https://github.com/adobe/da-nx/commit/fddddbc1014d06a7b136af9a7c78603180172dab))
* **chat:** restore history before accepting prompts ([4e0a529](https://github.com/adobe/da-nx/commit/4e0a52979f737fa7b474f21e86880857541e694f))
* **media-library:** make grid cards keyboard accessible ([ff70eac](https://github.com/adobe/da-nx/commit/ff70eac24f4662905bdf218af96effce4c2ee08f))
* **media-library:** make onboard site cards keyboard accessible ([ea7b246](https://github.com/adobe/da-nx/commit/ea7b2461672735fd287efb835872ad555b0ed9ef))
* **media-library:** mirror site card hover on keyboard focus ([6797fb0](https://github.com/adobe/da-nx/commit/6797fb05595036d6d49f487afd9d173c54037c59))

# [1.52.0](https://github.com/adobe/da-nx/compare/v1.51.2...v1.52.0) (2026-11-11)


### Bug Fixes

* **loc:** detect list-item review markers ([094c933](https://github.com/adobe/da-nx/commit/094c933d649faad4b1d72cf196cc1db7d69a3c4c))
* **loc:** keep unresolved deletions and grouped section attributes in smart rollout ([19010ed](https://github.com/adobe/da-nx/commit/19010ed6f21619b96a25f3c30410483a2d80cb08))
* **loc:** keep unresolved reviews on smart rollout and unify skipped label ([3be33b7](https://github.com/adobe/da-nx/commit/3be33b78f6752cb56fb15559931a19e74fe958d0))
* **loc:** rename mark in sync to set sync point, place it beside rollout ([a993ca9](https://github.com/adobe/da-nx/commit/a993ca910b0d1a99b3488305067965fde1ce9ef2))
* **loc:** skip rollout versions when seeding the first smart rollout ([c234d3c](https://github.com/adobe/da-nx/commit/c234d3c56a438aa574ea328571c1a1641451b3d7))
* **loc:** surface missing sync points and keep snapshot baselines ([339eede](https://github.com/adobe/da-nx/commit/339eede94fb53ec2095237d619f30542129fe7b0))


### Features

* **loc:** add opt-in smart-overwrite rollout that keeps local edits ([360756f](https://github.com/adobe/da-nx/commit/360756fca6f888be81411b5b7a3e2346c7a3c6b2))
* **loc:** first smart rollout is a merge review instead of baseline only ([8ae8d0c](https://github.com/adobe/da-nx/commit/8ae8d0c60ff53cd33c7192b431d5b51a3a9119e3))
* **loc:** honor merge-review rejections in smart rollouts ([c2151a2](https://github.com/adobe/da-nx/commit/c2151a27cb62e3968b4fdc1cf36f512d5c47275e))
* **loc:** mark in sync and baseline recording for smart-overwrite rollouts ([1e6f4db](https://github.com/adobe/da-nx/commit/1e6f4db6f627152ed3f041fbbbc376b953e2ba64))
* **loc:** record only the baseline on the first smart rollout ([cafb072](https://github.com/adobe/da-nx/commit/cafb0720375a4ba40ee140369dc618c396eb43f5))
* **loc:** report unchanged and needs-review pages after smart rollouts ([892fe6c](https://github.com/adobe/da-nx/commit/892fe6ca356f05b63637182bc21a06874eae7608))
* **loc:** seed first smart rollout from the parent's latest saved version ([3969c9b](https://github.com/adobe/da-nx/commit/3969c9ba3542e8a49705d89ab42bb8a2e8149beb))

## [1.51.2](https://github.com/adobe/da-nx/compare/v1.51.1...v1.51.2) (2026-11-11)


### Bug Fixes

* **loc:** handle languages without locales in rollout ([#915](https://github.com/adobe/da-nx/issues/915)) ([bb35897](https://github.com/adobe/da-nx/commit/bb35897ca62d295d4ecde284289ee2d7d899d325))

## [1.51.1](https://github.com/adobe/da-nx/compare/v1.51.0...v1.51.1) (2026-11-11)


### Bug Fixes

* **api:** forward mutation continuation tokens ([#984](https://github.com/adobe/da-nx/issues/984)) ([37b28d4](https://github.com/adobe/da-nx/commit/37b28d4335963593cb83fd0aef0c3a7f8e3a32de)), closes [adobe/da-live#1708](https://github.com/adobe/da-live/issues/1708)

# [1.51.0](https://github.com/adobe/da-nx/compare/v1.50.0...v1.51.0) (2026-11-11)


### Features

* **action-card:** icon slot for svg or any image ([#985](https://github.com/adobe/da-nx/issues/985)) ([0978f07](https://github.com/adobe/da-nx/commit/0978f0718d68572fa9709cad8e7c0951ce099de8))

# [1.50.0](https://github.com/adobe/da-nx/compare/v1.49.0...v1.50.0) (2026-11-11)


### Features

* **action-card:** add shared nx-action-card component ([#979](https://github.com/adobe/da-nx/issues/979)) ([a433cad](https://github.com/adobe/da-nx/commit/a433cad84eb7db1acfcdb3fc9f58c487e419385b))

# [1.49.0](https://github.com/adobe/da-nx/compare/v1.48.0...v1.49.0) (2026-11-11)


### Features

* **nav:** show logo-only branding by default ([#980](https://github.com/adobe/da-nx/issues/980)) ([367d2e9](https://github.com/adobe/da-nx/commit/367d2e99bd03e80044862fe2e00f61d61d6c3664))

# [1.48.0](https://github.com/adobe/da-nx/compare/v1.47.0...v1.48.0) (2026-11-10)


### Features

* **quick-edit:** support editable link-images ([#829](https://github.com/adobe/da-nx/issues/829)) ([ea1aa30](https://github.com/adobe/da-nx/commit/ea1aa30d468986f983dcb0f13da375f4578fa900))

# [1.47.0](https://github.com/adobe/da-nx/compare/v1.46.0...v1.47.0) (2026-11-10)


### Features

* **feedback:** add extensions category ([#975](https://github.com/adobe/da-nx/issues/975)) ([8c9089f](https://github.com/adobe/da-nx/commit/8c9089f3cda216bb282718875032fc62450440fd))

# [1.46.0](https://github.com/adobe/da-nx/compare/v1.45.1...v1.46.0) (2026-11-10)


### Features

* apply preflight suggestions via chat ([#910](https://github.com/adobe/da-nx/issues/910)) ([541c929](https://github.com/adobe/da-nx/commit/541c92929f17777dd54f07b0be847fa2d5540f3b))

## [1.45.1](https://github.com/adobe/da-nx/compare/v1.45.0...v1.45.1) (2026-11-10)


### Bug Fixes

* **editortoggle:** hide disabled toggle on canvas ([399d3c2](https://github.com/adobe/da-nx/commit/399d3c29e8da4b4bf1ac01e72ad5dbed6d08b5ee))

# [1.45.0](https://github.com/adobe/da-nx/compare/v1.44.2...v1.45.0) (2026-11-10)


### Bug Fixes

* **nav:** align branding with the shell navigation rail ([fdccd23](https://github.com/adobe/da-nx/commit/fdccd2382fc0e851a47008a3014cc5460f45b935))
* **nav:** keep logo sizing in css ([c840136](https://github.com/adobe/da-nx/commit/c84013616aec0f3e8321b9e14c174e39950fefb5))
* **nav:** preserve logo aspect ratio ([2aa3dc4](https://github.com/adobe/da-nx/commit/2aa3dc4a95e6d827ec49184546a3623e82be88fd))
* **nav:** use s2 bold typography for the product label ([69d3dac](https://github.com/adobe/da-nx/commit/69d3dac0dd04ecd7b4d6e5817edbc38944bf68ec))


### Features

* **nav:** support consumer-owned logo and product label ([2ea71d7](https://github.com/adobe/da-nx/commit/2ea71d7d39bc8cac64b5154168a95b1b814b93ce))

## [1.44.2](https://github.com/adobe/da-nx/compare/v1.44.1...v1.44.2) (2026-11-09)


### Bug Fixes

* **loc:** keep merged blocks in their own section ([0dcb6bf](https://github.com/adobe/da-nx/commit/0dcb6bf5ef5ef66cbf41e35067d582b5c93429c2)), closes [#968](https://github.com/adobe/da-nx/issues/968)
* **loc:** only line up sections when break counts match ([1cac016](https://github.com/adobe/da-nx/commit/1cac01672b5eb3d4e4eeb4868bbfb5d02cca8294))

## [1.44.1](https://github.com/adobe/da-nx/compare/v1.44.0...v1.44.1) (2026-11-09)


### Bug Fixes

* **quick-edit:** sync image versions after host editor updates ([21f1edf](https://github.com/adobe/da-nx/commit/21f1edfdc560ce1a7f9e6ff64bb44bc609fe0e8c))

# [1.44.0](https://github.com/adobe/da-nx/compare/v1.43.0...v1.44.0) (2026-11-09)


### Bug Fixes

* **picker:** isolate navigation styling from existing variants ([0d80f5d](https://github.com/adobe/da-nx/commit/0d80f5d65025f266dddb1496516d07c84fd9437c))
* **siteselector:** align dialog buttons and generalize picker variant ([3b49ec0](https://github.com/adobe/da-nx/commit/3b49ec0495de8dce6b12ea370479a3b128c5f653))
* **siteselector:** align menu typography and labels ([7688707](https://github.com/adobe/da-nx/commit/76887078a2b9310fdc8aa295f7bc337c0a04dc00))
* **siteselector:** build creation links without a DA listener ([f9b2b62](https://github.com/adobe/da-nx/commit/f9b2b621b85d975917555e93437132feb33df1f1))
* **siteselector:** close Add and sync selection when only the hash changes ([218be06](https://github.com/adobe/da-nx/commit/218be06fcfac2e372b2ad618d515adf0af3ac389))
* **siteselector:** contain focus ring and simplify selected label ([b4a7a15](https://github.com/adobe/da-nx/commit/b4a7a15ac5afb8c0c0ec6d15a6c2b05f8ce67a51))
* **siteselector:** hide picker when no sites are available ([a10b3af](https://github.com/adobe/da-nx/commit/a10b3af8156c9a6f002a4c579dc1ab50fa0f6970))
* **siteselector:** keep dropdown typography at size m ([97f82bb](https://github.com/adobe/da-nx/commit/97f82bbdfe15469864d94fbf4a5ec9a15433e746))
* **siteselector:** open added site in browse ([e67bd90](https://github.com/adobe/da-nx/commit/e67bd90f9a64571507129e9ef28a952fcbc2dda4))
* **siteselector:** render add icon inline across origins ([38a6372](https://github.com/adobe/da-nx/commit/38a6372db0c9764caff8c6b84f6e8907636e9ce3))
* **siteselector:** restore section title color and taller menu rows ([97d950a](https://github.com/adobe/da-nx/commit/97d950a3f8021965f852de77c7ba06f01b9d84de))
* **siteselector:** show shared add button for empty sites ([5b21811](https://github.com/adobe/da-nx/commit/5b218112a16aa6ba83d073db7b889d32605e1e8a))


### Features

* **siteselector:** add standalone shared site selector ([83e6875](https://github.com/adobe/da-nx/commit/83e687599d1f389aa725ba2753465f1f68e75b6b))

# [1.43.0](https://github.com/adobe/da-nx/compare/v1.42.1...v1.43.0) (2026-11-09)


### Features

* **styles:** export emphasized shadow token ([f7c52e6](https://github.com/adobe/da-nx/commit/f7c52e602a8514dd8a08d3887c277380e6768de7))

## [1.42.1](https://github.com/adobe/da-nx/compare/v1.42.0...v1.42.1) (2026-11-06)


### Bug Fixes

* **chat-ao:** show a skills-only menu on the CMA harness, no Coworker items ([#966](https://github.com/adobe/da-nx/issues/966)) ([c051805](https://github.com/adobe/da-nx/commit/c05180589d7b8acba4d083e2f923ca6b613f5adf))

# [1.42.0](https://github.com/adobe/da-nx/compare/v1.41.0...v1.42.0) (2026-11-06)


### Features

* **aem-assets:** add an images-only filter ([#800](https://github.com/adobe/da-nx/issues/800)) ([433d05d](https://github.com/adobe/da-nx/commit/433d05de29545e905efb11504f3dcd021ffc557f))

# [1.41.0](https://github.com/adobe/da-nx/compare/v1.40.1...v1.41.0) (2026-11-06)


### Bug Fixes

* **quick-edit:** accept bridged asset image replacements ([cfbf204](https://github.com/adobe/da-nx/commit/cfbf20495e477ab523cfef1b3657470780cb52aa))
* **quick-edit:** highlight bridged asset drop targets ([366e48d](https://github.com/adobe/da-nx/commit/366e48de272569850e3c8a9c7c9c15e69f683f60))
* **sdk:** preserve drops on capture release and report cancellations ([a2a7ef4](https://github.com/adobe/da-nx/commit/a2a7ef4327d28cdd8ccad7d01448a0d45a6dbbbe))


### Features

* **quick-edit:** support native extension drops ([7f212c9](https://github.com/adobe/da-nx/commit/7f212c9ede64ba3a9351caaa04fcae53ed998dad))
* **sdk:** add host-managed extension dragging ([1e8216e](https://github.com/adobe/da-nx/commit/1e8216e5d4915064dbe22c1201bb666d1886a298))
* support drag and drop in AEM asset selector props ([7cf7ae4](https://github.com/adobe/da-nx/commit/7cf7ae4ccb58c163cc7f0108a3320a42ebf04f58))
* support rail mode in AEM asset selector props ([66d99f5](https://github.com/adobe/da-nx/commit/66d99f52f9319dd76e8b2e132a315240b4765c15))

## [1.40.1](https://github.com/adobe/da-nx/compare/v1.40.0...v1.40.1) (2026-11-06)


### Bug Fixes

* **card:** avoid top-level await for safari stylesheet loading ([#964](https://github.com/adobe/da-nx/issues/964)) ([dedc910](https://github.com/adobe/da-nx/commit/dedc91037bc5ee01baca4fbec7038d689280043f))

# [1.40.0](https://github.com/adobe/da-nx/compare/v1.39.0...v1.40.0) (2026-11-05)


### Features

* **chat-ao:** gate CMA on ew.cma flag + IMS entitlement, remove activation key ([#948](https://github.com/adobe/da-nx/issues/948)) ([ea2d001](https://github.com/adobe/da-nx/commit/ea2d001f6f3352046ea46124acd8a0eca38097ec)), closes [#192](https://github.com/adobe/da-nx/issues/192) [#195](https://github.com/adobe/da-nx/issues/195) [#962](https://github.com/adobe/da-nx/issues/962)

# [1.39.0](https://github.com/adobe/da-nx/compare/v1.38.0...v1.39.0) (2026-11-04)


### Features

* **loc:** expose public localization core ([#801](https://github.com/adobe/da-nx/issues/801)) ([dfd37a4](https://github.com/adobe/da-nx/commit/dfd37a489a0112ca037dd2b5b930633e48c35dde)), closes [#913](https://github.com/adobe/da-nx/issues/913) [#920](https://github.com/adobe/da-nx/issues/920)

# [1.38.0](https://github.com/adobe/da-nx/compare/v1.37.1...v1.38.0) (2026-11-04)


### Features

* **styles:** export spectrum indigo palette ([781519e](https://github.com/adobe/da-nx/commit/781519e29e8dd2bb35d4c04b5cb633bc8bc3abb0))

## [1.37.1](https://github.com/adobe/da-nx/compare/v1.37.0...v1.37.1) (2026-11-04)


### Bug Fixes

* **aem-assets:** reject unpublished assets ([#834](https://github.com/adobe/da-nx/issues/834)) ([b4933e6](https://github.com/adobe/da-nx/commit/b4933e6e928975eaa4990df3729dfd54ac5429f0))

# [1.37.0](https://github.com/adobe/da-nx/compare/v1.36.0...v1.37.0) (2026-11-04)


### Features

* share chat session between full chat + compact variant ([#950](https://github.com/adobe/da-nx/issues/950)) ([34e2393](https://github.com/adobe/da-nx/commit/34e23939e7ff6d05d2c789dda31f854a8faff410))

# [1.36.0](https://github.com/adobe/da-nx/compare/v1.35.0...v1.36.0) (2026-11-03)


### Bug Fixes

* **shell:** recheck chat availability on hash navigation ([4ffac45](https://github.com/adobe/da-nx/commit/4ffac45ddd59bb3e6bda7ab33b91f464d5c5c43a))


### Features

* **shell:** open chat through existing SDK prompt action ([a813ef6](https://github.com/adobe/da-nx/commit/a813ef6d5fae8a4122b919f23997a52258c27800))

# [1.35.0](https://github.com/adobe/da-nx/compare/v1.34.0...v1.35.0) (2026-11-03)


### Features

* **loc:** resolve locale placeholders during rollout ([4a06a14](https://github.com/adobe/da-nx/commit/4a06a144d8fad6b17f33759d0fb434d2e31a24d8))

# [1.34.0](https://github.com/adobe/da-nx/compare/v1.33.0...v1.34.0) (2026-11-03)


### Features

* **chat:** notify subscribers when a turn finishes ([53ecef2](https://github.com/adobe/da-nx/commit/53ecef210a3612eec52ccf24501b68887c2e9dc4))

# [1.33.0](https://github.com/adobe/da-nx/compare/v1.32.0...v1.33.0) (2026-11-03)


### Features

* **chat-ao:** improved slash menu ([#889](https://github.com/adobe/da-nx/issues/889)) ([7444db0](https://github.com/adobe/da-nx/commit/7444db0c09543f81a056a54c72d70a9dd6ac43f4))

# [1.32.0](https://github.com/adobe/da-nx/compare/v1.31.0...v1.32.0) (2026-11-03)


### Features

* **styles:** expose complete turquoise and purple scales ([c0bfad1](https://github.com/adobe/da-nx/commit/c0bfad1e5ec522e076ad5e3f5206a64f1d7fcb39))
* **styles:** expose landing tile surface tokens ([4c97d68](https://github.com/adobe/da-nx/commit/4c97d689acf348f8bd4001b705db1d3ea58e412f)), closes [adobe/da-live#1517](https://github.com/adobe/da-live/issues/1517)

# [1.31.0](https://github.com/adobe/da-nx/compare/v1.30.0...v1.31.0) (2026-11-02)


### Features

* add basic artifact renderers ([#885](https://github.com/adobe/da-nx/issues/885)) ([133a0a7](https://github.com/adobe/da-nx/commit/133a0a7d78070cc0ed501d619f956074617dd7f7))

# [1.30.0](https://github.com/adobe/da-nx/compare/v1.29.1...v1.30.0) (2026-11-02)


### Features

* add chat option to side nav ([#922](https://github.com/adobe/da-nx/issues/922)) ([655b8bb](https://github.com/adobe/da-nx/commit/655b8bb547d45d8ab61b932e062defd3a66de0fd))

## [1.29.1](https://github.com/adobe/da-nx/compare/v1.29.0...v1.29.1) (2026-10-29)


### Bug Fixes

* **glaas:** preserve translated images and improve multimodal saves ([#888](https://github.com/adobe/da-nx/issues/888)) ([5f0bc5c](https://github.com/adobe/da-nx/commit/5f0bc5cb774f6700e85f9a2dd70e88da66f1836b))

# [1.29.0](https://github.com/adobe/da-nx/compare/v1.28.1...v1.29.0) (2026-10-29)


### Bug Fixes

* **loc:** keep save/connector error messages visible ([#821](https://github.com/adobe/da-nx/issues/821)) ([e83573f](https://github.com/adobe/da-nx/commit/e83573f96c4549e26c2a2fbe32bbd96b4c3c1098))


### Features

* **loc:** detect each project's source root from its URLs ([#870](https://github.com/adobe/da-nx/issues/870)) ([347926d](https://github.com/adobe/da-nx/commit/347926d88d08a8afc33cd8b0c0263cd979863fea))

## [1.28.1](https://github.com/adobe/da-nx/compare/v1.28.0...v1.28.1) (2026-10-29)


### Bug Fixes

* **loc:** keep the target's own blocks when their hash was rejected ([#930](https://github.com/adobe/da-nx/issues/930)) ([2d9eaa9](https://github.com/adobe/da-nx/commit/2d9eaa91cf72f54f83d4d7ff82bcfc53bc3c9ca8))

# [1.28.0](https://github.com/adobe/da-nx/compare/v1.27.3...v1.28.0) (2026-10-29)


### Features

* expose site nav actions area ([#927](https://github.com/adobe/da-nx/issues/927)) ([4ecb564](https://github.com/adobe/da-nx/commit/4ecb5648c15a0aa09445dd40313ca9fae0214f80))

## [1.27.3](https://github.com/adobe/da-nx/compare/v1.27.2...v1.27.3) (2026-10-29)


### Bug Fixes

* improve card ([#929](https://github.com/adobe/da-nx/issues/929)) ([cc6052f](https://github.com/adobe/da-nx/commit/cc6052f014be0eb8c684970a8ddd51a6908c8462))

## [1.27.2](https://github.com/adobe/da-nx/compare/v1.27.1...v1.27.2) (2026-10-29)


### Bug Fixes

* **quick-edit:** decorate buttons and icons after inline edits ([a667fb2](https://github.com/adobe/da-nx/commit/a667fb2fe1709c03926857ac1015e9acaa58e24c))
* refresh descendant indices when settling quick-edit editors ([a04f115](https://github.com/adobe/da-nx/commit/a04f115439b5adc5b407928978591dd84c00ed65))

## [1.27.1](https://github.com/adobe/da-nx/compare/v1.27.0...v1.27.1) (2026-10-29)


### Bug Fixes

* **loc:** resolve URLs under per-row source locations ([#793](https://github.com/adobe/da-nx/issues/793)) ([fb5d3d3](https://github.com/adobe/da-nx/commit/fb5d3d342c49743c009eacde97dc0f435aaeddb6)), closes [#792](https://github.com/adobe/da-nx/issues/792)

# [1.27.0](https://github.com/adobe/da-nx/compare/v1.26.0...v1.27.0) (2026-10-28)


### Features

* extract chat input ([#925](https://github.com/adobe/da-nx/issues/925)) ([fb4a402](https://github.com/adobe/da-nx/commit/fb4a4026856bec0a0a63dcc325c02395ae227ea2))

# [1.26.0](https://github.com/adobe/da-nx/compare/v1.25.0...v1.26.0) (2026-10-27)


### Features

* retain org on redirect to coworker ([#914](https://github.com/adobe/da-nx/issues/914)) ([e79af62](https://github.com/adobe/da-nx/commit/e79af62ec1a23f9e245c62ba05890df8bbb3c17b))

# [1.25.0](https://github.com/adobe/da-nx/compare/v1.24.0...v1.25.0) (2026-10-27)


### Features

* **picker:** add multiple selection to nx-picker ([#902](https://github.com/adobe/da-nx/issues/902)) ([89b6c06](https://github.com/adobe/da-nx/commit/89b6c0620ae3eff424c7d83f7f1f6dda96c782f6))

# [1.24.0](https://github.com/adobe/da-nx/compare/v1.23.4...v1.24.0) (2026-10-27)


### Features

* shared card ([#899](https://github.com/adobe/da-nx/issues/899)) ([1fe9cce](https://github.com/adobe/da-nx/commit/1fe9cce4838651a55a2f50dab3e0b32246f66738))

## [1.23.4](https://github.com/adobe/da-nx/compare/v1.23.3...v1.23.4) (2026-10-27)


### Bug Fixes

* bring back ao chat artifacts ([#883](https://github.com/adobe/da-nx/issues/883)) ([e9a0917](https://github.com/adobe/da-nx/commit/e9a091749dc65f8290f112c985e3219fb1e98e32))

## [1.23.3](https://github.com/adobe/da-nx/compare/v1.23.2...v1.23.3) (2026-10-26)


### Bug Fixes

* **loc:** drop empty locales so locale count does not throw ([#901](https://github.com/adobe/da-nx/issues/901)) ([b9e80ea](https://github.com/adobe/da-nx/commit/b9e80eaa1bea61cf9e40c207bdb1c77892014a3e))

## [1.23.2](https://github.com/adobe/da-nx/compare/v1.23.1...v1.23.2) (2026-10-26)


### Bug Fixes

* extend nx-pills ([#903](https://github.com/adobe/da-nx/issues/903)) ([949be9d](https://github.com/adobe/da-nx/commit/949be9dc26652be9fb67bc6d2c45598b70c28b26))

## [1.23.1](https://github.com/adobe/da-nx/compare/v1.23.0...v1.23.1) (2026-10-26)


### Bug Fixes

* **ew:** revert chat fail-closed changes from pr 760 ([f93eeab](https://github.com/adobe/da-nx/commit/f93eeab25096ee686d56c452f44de51017ed484d)), closes [#760](https://github.com/adobe/da-nx/issues/760)

# [1.23.0](https://github.com/adobe/da-nx/compare/v1.22.0...v1.23.0) (2026-10-23)


### Features

* add m support for pills ([#898](https://github.com/adobe/da-nx/issues/898)) ([5dd6baf](https://github.com/adobe/da-nx/commit/5dd6baf3eadaceec3590789fd6c90eb5ed82239d))
* **marketplace:** filter extensions by category via block options ([#900](https://github.com/adobe/da-nx/issues/900)) ([ba1ec37](https://github.com/adobe/da-nx/commit/ba1ec374baf821b5ca11c317fbc64a7e10ea607a))

# [1.23.0](https://github.com/adobe/da-nx/compare/v1.22.0...v1.23.0) (2026-10-23)


### Features

* add m support for pills ([#898](https://github.com/adobe/da-nx/issues/898)) ([5dd6baf](https://github.com/adobe/da-nx/commit/5dd6baf3eadaceec3590789fd6c90eb5ed82239d))

# [1.22.0](https://github.com/adobe/da-nx/compare/v1.21.3...v1.22.0) (2026-10-23)


### Features

* **ew:** link send dialog urls and show the production host ([#897](https://github.com/adobe/da-nx/issues/897)) ([2e0ef1a](https://github.com/adobe/da-nx/commit/2e0ef1a55db5f6b5b3df567e5e07791399d1cdbd))

## [1.21.3](https://github.com/adobe/da-nx/compare/v1.21.2...v1.21.3) (2026-10-23)


### Bug Fixes

* expose user surface to ao ([#890](https://github.com/adobe/da-nx/issues/890)) ([f7c1d25](https://github.com/adobe/da-nx/commit/f7c1d25795a11411dda42a96dde2fdfd50b19517))

## [1.21.2](https://github.com/adobe/da-nx/compare/v1.21.1...v1.21.2) (2026-10-22)


### Bug Fixes

* **ew:** fail closed on chat when a config layer is unreadable ([5f547f7](https://github.com/adobe/da-nx/commit/5f547f7293420e41a3f025416185a97f8b8f9d05))
* **ew:** limit chat fail-closed policy to access errors ([2a1bb93](https://github.com/adobe/da-nx/commit/2a1bb93450533978b93c8d3885abbd0fd49867f3))

## [1.21.1](https://github.com/adobe/da-nx/compare/v1.21.0...v1.21.1) (2026-10-22)


### Bug Fixes

* **quick-edit:** first native click forwarded to RUM ([efeb620](https://github.com/adobe/da-nx/commit/efeb6206229accff09459493137fb1e8d34d07f3))

# [1.21.0](https://github.com/adobe/da-nx/compare/v1.20.1...v1.21.0) (2026-10-22)


### Features

* add loading spinners and Copy all visibility to translate view ([#709](https://github.com/adobe/da-nx/issues/709)) ([45f6ed8](https://github.com/adobe/da-nx/commit/45f6ed8f258883752f99ad6852dd6075ef137ba2))

## [1.20.1](https://github.com/adobe/da-nx/compare/v1.20.0...v1.20.1) (2026-10-21)


### Bug Fixes

* **editortoggle:** hide disabled editor toggle only on edit ([4325dca](https://github.com/adobe/da-nx/commit/4325dca2ba87aa582af46a13a413835ef66a2fad))

# [1.20.0](https://github.com/adobe/da-nx/compare/v1.19.0...v1.20.0) (2026-10-21)


### Bug Fixes

* **ew:** forward WYSIWYG iframe clicks for RUM (adobe/da-live[#1324](https://github.com/adobe/da-nx/issues/1324)) ([4bd6625](https://github.com/adobe/da-nx/commit/4bd6625d9d09fa5f6d438bdec5ca8d111a3f5c85))
* **quick-edit:** align forwarded click target with RUM enhancer format ([0e7b39b](https://github.com/adobe/da-nx/commit/0e7b39bce56d6621b6518bac40e33ef12404c5ca))
* **quick-edit:** attribute iframe text clicks to layout ([3f365f3](https://github.com/adobe/da-nx/commit/3f365f316a382f13d4c448e5b280e7196a4e8afa))
* **quick-edit:** preserve native clicks on block selection labels ([a3d12f7](https://github.com/adobe/da-nx/commit/a3d12f75fb2815400515357953345d13780eea1f))


### Features

* identify editor as the source of rum clicks ([b61f2a8](https://github.com/adobe/da-nx/commit/b61f2a80b9c82bfc76f91da8af8ce8be96212244))

# [1.19.0](https://github.com/adobe/da-nx/compare/v1.18.0...v1.19.0) (2026-10-20)


### Bug Fixes

* **sl:** add select() and default type=text to sl-input ([#843](https://github.com/adobe/da-nx/issues/843)) ([a81d367](https://github.com/adobe/da-nx/commit/a81d367335cdb79e986d99117e201199727d0139))


### Features

* **shared:** add treegrid keyboard navigation util ([#838](https://github.com/adobe/da-nx/issues/838)) ([a459d5f](https://github.com/adobe/da-nx/commit/a459d5f70e10fc8d10ec896dae769c1cdb8f42c9))

# [1.18.0](https://github.com/adobe/da-nx/compare/v1.17.0...v1.18.0) (2026-10-20)


### Bug Fixes

* **form:** import getFirstSheet locally in daConfig ([eb40054](https://github.com/adobe/da-nx/commit/eb4005428b3813f0425564ef176cc5f4598bb929))
* **quick-edit:** shift later indices when creating an editor from a host edit ([ccbb6d6](https://github.com/adobe/da-nx/commit/ccbb6d6359d97a15722fa6970ac6b38140d9a537))
* **styles:** adjust padding for preview ([65d8ad7](https://github.com/adobe/da-nx/commit/65d8ad72d521e0d8e871cb4a5943b41e35b34c3b))


### Features

* **form:** add editor.preview config flag ([09b9e05](https://github.com/adobe/da-nx/commit/09b9e05e7407995269774aa1176fcb96d02370f7))

# [1.17.0](https://github.com/adobe/da-nx/compare/v1.16.6...v1.17.0) (2026-10-20)


### Bug Fixes

* **sdk:** isolate live document subscriber failures ([92002c4](https://github.com/adobe/da-nx/commit/92002c436cafc9a645a312ff40d64e5d3d7e582b))


### Features

* add live document and HTML replacement SDK actions ([6caa671](https://github.com/adobe/da-nx/commit/6caa6719f3e970a6d74d1c60efa3fc31f5ffc392))

## [1.16.6](https://github.com/adobe/da-nx/compare/v1.16.5...v1.16.6) (2026-10-19)


### Bug Fixes

* use the coworker UI for Experience Context ([#876](https://github.com/adobe/da-nx/issues/876)) ([ae51965](https://github.com/adobe/da-nx/commit/ae51965092d49f7603e8dee4ea82bc5995c32c77))

## [1.16.5](https://github.com/adobe/da-nx/compare/v1.16.4...v1.16.5) (2026-10-19)


### Bug Fixes

* **quick-edit:** preserve wrappers when editing nested blocks ([e5d4806](https://github.com/adobe/da-nx/commit/e5d4806da0f029ad762b4871a013d79e038d16b5))

## [1.16.4](https://github.com/adobe/da-nx/compare/v1.16.3...v1.16.4) (2026-10-16)


### Bug Fixes

* display the correct message when there is an error ([#862](https://github.com/adobe/da-nx/issues/862)) ([9c45996](https://github.com/adobe/da-nx/commit/9c45996d2fe85c02535aa898584a8494069fc1d3))

## [1.16.3](https://github.com/adobe/da-nx/compare/v1.16.2...v1.16.3) (2026-10-16)


### Bug Fixes

* raise preflight timeout to 5 min, to account for ai checks ([#852](https://github.com/adobe/da-nx/issues/852)) ([94326c2](https://github.com/adobe/da-nx/commit/94326c2c80b86a2b43d8c23d0cbaa7fb12371519))

## [1.16.2](https://github.com/adobe/da-nx/compare/v1.16.1...v1.16.2) (2026-10-16)


### Bug Fixes

* support for browse ui ([#853](https://github.com/adobe/da-nx/issues/853)) ([82e1b63](https://github.com/adobe/da-nx/commit/82e1b6367b5557990f13107aef76fdcfe052283a))

## [1.16.1](https://github.com/adobe/da-nx/compare/v1.16.0...v1.16.1) (2026-10-15)


### Bug Fixes

* **forms:** fall back to main without canvas branch state ([3f523c8](https://github.com/adobe/da-nx/commit/3f523c82648e7f09bfdd1ae9a97accde522f1c6d))
* **forms:** honor metadata preview URLs without canvas branch state ([15583b9](https://github.com/adobe/da-nx/commit/15583b90333f8331381f350521b03a872d8a18b7))

# [1.16.0](https://github.com/adobe/da-nx/compare/v1.15.1...v1.16.0) (2026-10-15)


### Bug Fixes

* branch resolution and fail early ([177c4fb](https://github.com/adobe/da-nx/commit/177c4fbcd1083237c21b6b183bfc9fef46e6b283))
* **ew:** harden branch compatibility and cancellation ([350e872](https://github.com/adobe/da-nx/commit/350e87263b7c635ed3b5798c491640ae9fc349e3))
* **ew:** use authoritative canvas branch state ([af8d777](https://github.com/adobe/da-nx/commit/af8d777dfa213524c00d701320ab1e0bc90ea2c6))
* remove redundant preview branch error logging ([3823263](https://github.com/adobe/da-nx/commit/3823263806b84bcc944efd09c123801f97b528cc))


### Features

* fetch from config or query string the branch name and surface it into the sareable deploy URL ([6ca178d](https://github.com/adobe/da-nx/commit/6ca178d9a4c1162c404f1c29545895d6c1cb5d0d))

## [1.15.1](https://github.com/adobe/da-nx/compare/v1.15.0...v1.15.1) (2026-10-14)


### Bug Fixes

* **quick-edit:** require exact preview update targets ([7d4b388](https://github.com/adobe/da-nx/commit/7d4b388913a041bfc15082518d1f84fd1bcde724))

# [1.15.0](https://github.com/adobe/da-nx/compare/v1.14.1...v1.15.0) (2026-10-14)


### Features

* **sdk:** add comparison and save actions ([#818](https://github.com/adobe/da-nx/issues/818)) ([2c70c3a](https://github.com/adobe/da-nx/commit/2c70c3a97c258d18f8d2fb20baa01bf6833f0d9d)), closes [adobe/da-live#1405](https://github.com/adobe/da-live/issues/1405)

## [1.14.1](https://github.com/adobe/da-nx/compare/v1.14.0...v1.14.1) (2026-10-13)


### Bug Fixes

* **quick-edit:** shift later indices when creating an editor from a host edit ([875bfca](https://github.com/adobe/da-nx/commit/875bfca0b4e51a0b2ee2fbea3b6b44a6cd98767a))

# [1.14.0](https://github.com/adobe/da-nx/compare/v1.13.0...v1.14.0) (2026-10-13)


### Features

* use scopes to reload sections and blocks individually ([83d6138](https://github.com/adobe/da-nx/commit/83d613876ab41a33d0bf074f5389e01a40978040))

# [1.13.0](https://github.com/adobe/da-nx/compare/v1.12.2...v1.13.0) (2026-10-13)


### Features

* shared search field ([#823](https://github.com/adobe/da-nx/issues/823)) ([73b68eb](https://github.com/adobe/da-nx/commit/73b68eb67b5ff9fe272d2282bbc37847d8db6457))

## [1.12.2](https://github.com/adobe/da-nx/compare/v1.12.1...v1.12.2) (2026-10-13)


### Bug Fixes

* **ew:** clarify history save warning ([542b03d](https://github.com/adobe/da-nx/commit/542b03da163744e257c784de5d98ee6505c774e9))
* **ew:** notify history after version creation ([dfef8ff](https://github.com/adobe/da-nx/commit/dfef8ff20317134db638edefa81e8b5c02802776)), closes [adobe/da-live#1269](https://github.com/adobe/da-live/issues/1269)
* **ew:** remove version save warning ([1c10a15](https://github.com/adobe/da-nx/commit/1c10a159c465962e1a972ee625be98e73b0f71e0))
* **toast:** size dismiss icon to 16px ([0589269](https://github.com/adobe/da-nx/commit/058926983eeee863155fbd7feac4d71c3f95d543))

## [1.12.1](https://github.com/adobe/da-nx/compare/v1.12.0...v1.12.1) (2026-10-12)


### Bug Fixes

* **chat-ao:** add 4px spacing between New chat and close buttons ([6b71cbe](https://github.com/adobe/da-nx/commit/6b71cbeec75cede789712f36062698660a1625c4))
* **chat-ao:** address review feedback on New chat button ([f76943c](https://github.com/adobe/da-nx/commit/f76943c64ce95a22a2dcedc75f1953ebcaa54d64))
* **chat-ao:** bump New chat button border-radius to 16px ([1d2bde3](https://github.com/adobe/da-nx/commit/1d2bde342e5be58a44e9e5cc853323bcd3370aa7))
* **chat-ao:** center-align header buttons, drop bold weight from New chat label ([6fad526](https://github.com/adobe/da-nx/commit/6fad526de3c76e8de83eb2d6316b0d05498e522a))
* **chat-ao:** fall back to old icon if Coworker icon fetch fails ([8a54ce3](https://github.com/adobe/da-nx/commit/8a54ce349cc3d582fb73afd055ab9d290a2ebde0))
* **chat-ao:** fetch new Coworker icon from nx2's own origin, not codeBase ([bc2794b](https://github.com/adobe/da-nx/commit/bc2794b966f96cb9d3447c242fbd29a3d9890750))
* **chat-ao:** restore gray border on New chat button, 12px radius, 28px height ([024e63a](https://github.com/adobe/da-nx/commit/024e63aabc7e07ac515785cca1aadd115b7c56be))
* **chat-ao:** size New chat button to compact 24px scale (12px text, 16px icon) ([94b962b](https://github.com/adobe/da-nx/commit/94b962b0430abe1cd26a27d81037c7f669a0133a))
* **chat-ao:** swap New chat border for hover-only highlight ([0310d9a](https://github.com/adobe/da-nx/commit/0310d9aee595a7ab8dd5087e60c38bd4a295a5ea))
* **chat-ao:** use distinct Coworker icon for New chat button ([c8dbcd4](https://github.com/adobe/da-nx/commit/c8dbcd4aaa3f4ef893130726a1cc384a8d23fc69)), closes [adobe/da-live#1355](https://github.com/adobe/da-live/issues/1355)
* **chat-ao:** use published CDN icon for Coworker New chat button ([22a67e1](https://github.com/adobe/da-nx/commit/22a67e1a33c50b8b6a20598ef6db1257dad0fa96))
* **chat-ao:** use secondary not primary variant colors for New chat button ([93a6e03](https://github.com/adobe/da-nx/commit/93a6e0381d18c8a8225d51bbb8df0b12460f32c8))
* **chat-ao:** win specificity battle vs chat-ao.css :host button border:none ([c5a0a9d](https://github.com/adobe/da-nx/commit/c5a0a9d6c219a27e3c4a4c7540f708e458aa8e5f))
* **svg:** loadHrefSvg should never reject on fetch failure ([e6dcc24](https://github.com/adobe/da-nx/commit/e6dcc24a34daf6d7c30752fb1dc446a6ddec16a3))

# [1.12.0](https://github.com/adobe/da-nx/compare/v1.11.0...v1.12.0) (2026-10-09)


### Features

* **marketplace:** add marketplace block ([#840](https://github.com/adobe/da-nx/issues/840)) ([eac81c4](https://github.com/adobe/da-nx/commit/eac81c4dee2e3ff298bd1cb533d94d3bab1efc50))

# [1.11.0](https://github.com/adobe/da-nx/compare/v1.10.0...v1.11.0) (2026-10-09)


### Bug Fixes

* **quick-edit:** attach editors only once a section has loaded ([b37fb12](https://github.com/adobe/da-nx/commit/b37fb12d25705cae7b32970fc0b6c80afc8f5fce))
* **quick-edit:** create editors on demand instead of for every element ([11226b7](https://github.com/adobe/da-nx/commit/11226b78b875aceeef9061c6646df86f85db14f0))


### Features

* **aem-assets:** preserve last folder between asset picker openings ([2043c03](https://github.com/adobe/da-nx/commit/2043c037096fd04de53d9348cbaa167790893346)), closes [adobe/da-live#1346](https://github.com/adobe/da-live/issues/1346) [adobe/da-live#1400](https://github.com/adobe/da-live/issues/1400)

# [1.10.0](https://github.com/adobe/da-nx/compare/v1.9.1...v1.10.0) (2026-10-08)


### Features

* **chat-ao:** add CMA bridge controller subclass ([#811](https://github.com/adobe/da-nx/issues/811)) ([6b57821](https://github.com/adobe/da-nx/commit/6b578214f8bd7b5b4aec552235f6e60760f6655d))

## [1.9.1](https://github.com/adobe/da-nx/compare/v1.9.0...v1.9.1) (2026-10-07)


### Bug Fixes

* **loc:** skip glaas status polling for terminal languages ([#820](https://github.com/adobe/da-nx/issues/820)) ([3bd23db](https://github.com/adobe/da-nx/commit/3bd23db18643fa8b22d767346f28029f08d73970))

# [1.9.0](https://github.com/adobe/da-nx/compare/v1.8.2...v1.9.0) (2026-10-06)


### Features

* implement cancelTranslation for the Smartling connector ([#710](https://github.com/adobe/da-nx/issues/710)) ([bfdc2d7](https://github.com/adobe/da-nx/commit/bfdc2d795cc14738b93f08f90dd233fcb8ec5758))

## [1.8.2](https://github.com/adobe/da-nx/compare/v1.8.1...v1.8.2) (2026-10-06)


### Bug Fixes

* **quick-edit:** keep image uploads through concurrent edits ([e470eb9](https://github.com/adobe/da-nx/commit/e470eb96203a5a83f890dfd0ae9f6bffd2426b91))
* **quick-edit:** replace indexed images reliably ([827f538](https://github.com/adobe/da-nx/commit/827f53834997ee9c1c42b2ee13e91dfc10271167))

## [1.8.1](https://github.com/adobe/da-nx/compare/v1.8.0...v1.8.1) (2026-10-06)


### Bug Fixes

* **form:** remove double vertical scrollbar ([#804](https://github.com/adobe/da-nx/issues/804)) ([e3b2d40](https://github.com/adobe/da-nx/commit/e3b2d405cc7657d32d370bb8a0ace259dc31ef27))

# [1.8.0](https://github.com/adobe/da-nx/compare/v1.7.1...v1.8.0) (2026-10-05)


### Features

* **aem-assets:** add shared AEM Assets module ([d37e4a8](https://github.com/adobe/da-nx/commit/d37e4a8d356c1985c062622b7fca2dbaa0a31450))
* shared switch ([#777](https://github.com/adobe/da-nx/issues/777)) ([d021843](https://github.com/adobe/da-nx/commit/d021843e189de76ff03b7854f1416dd694809024))

## [1.7.1](https://github.com/adobe/da-nx/compare/v1.7.0...v1.7.1) (2026-10-02)


### Bug Fixes

* streamline prev/pub actions ([b0404f2](https://github.com/adobe/da-nx/commit/b0404f2b15f278ec883f43c4a6871bf22be29e5e))
* streamline prev/pub actions ([a19f071](https://github.com/adobe/da-nx/commit/a19f0717c3aaf9c931ebf660e1597b9913e10c92))

# [1.7.0](https://github.com/adobe/da-nx/compare/v1.6.0...v1.7.0) (2026-10-01)


### Features

* introduce field variant for picker ([#797](https://github.com/adobe/da-nx/issues/797)) ([58b4ac5](https://github.com/adobe/da-nx/commit/58b4ac5c751064da03f6c91aa5a50c55aac80407))

# [1.6.0](https://github.com/adobe/da-nx/compare/v1.5.0...v1.6.0) (2026-10-01)


### Features

* **picker:** support color swatches on items and trigger ([#796](https://github.com/adobe/da-nx/issues/796)) ([e258b4d](https://github.com/adobe/da-nx/commit/e258b4d555ab9b8c7ba0952d54fa32895abdf3cb))

# [1.5.0](https://github.com/adobe/da-nx/compare/v1.4.1...v1.5.0) (2026-10-01)


### Features

* **whatsnew:** add what's new nav button and dialog ([#744](https://github.com/adobe/da-nx/issues/744)) ([b2bd965](https://github.com/adobe/da-nx/commit/b2bd9652b40134bac02c0f6323e6c0b67723ce30)), closes [#1140](https://github.com/adobe/da-nx/issues/1140) [#F8F8F8](https://github.com/adobe/da-nx/issues/F8F8F8)

## [1.4.1](https://github.com/adobe/da-nx/compare/v1.4.0...v1.4.1) (2026-10-01)


### Bug Fixes

* **chat-ao:** send x-site in AUTH so the CMA session is site-scoped ([#791](https://github.com/adobe/da-nx/issues/791)) ([d92748a](https://github.com/adobe/da-nx/commit/d92748a80ad430827a7ed271e60a3ad6b4feaf28))

# [1.4.0](https://github.com/adobe/da-nx/compare/v1.3.0...v1.4.0) (2026-10-01)


### Bug Fixes

* **ew:** align deploy popover to Figma spec ([1bcaf44](https://github.com/adobe/da-nx/commit/1bcaf44f9f13164a3d42bc10063a813f165e1ea7)), closes [#e1e1e1](https://github.com/adobe/da-nx/issues/e1e1e1) [3b63fb/#cbe2fe](https://github.com/adobe/da-nx/issues/cbe2fe) [12b867/#edfcf1](https://github.com/adobe/da-nx/issues/edfcf1) [#749](https://github.com/adobe/da-nx/issues/749)
* **ew:** drop the Deploy header/icon from the deploy popover ([3886686](https://github.com/adobe/da-nx/commit/3886686cf4374ad37a8f6fe2095ce502c1dbbc56)), closes [#749](https://github.com/adobe/da-nx/issues/749)
* **ew:** label live as "Publish" and hide URL when not deployed ([32445b4](https://github.com/adobe/da-nx/commit/32445b4682046511e10ddc70a1887f16ee2bf13b))
* **ew:** set selected card divider to 60% opacity ([62e6db6](https://github.com/adobe/da-nx/commit/62e6db6d0ffc91960e1b706f936fc8a63b014ecc))
* **ew:** use a native radio input for deploy card selection ([8109980](https://github.com/adobe/da-nx/commit/8109980de9278db2fdf00934031e8eebc7fae267)), closes [#749](https://github.com/adobe/da-nx/issues/749)
* icons ([1793837](https://github.com/adobe/da-nx/commit/1793837612505fc78a00bb9f2468d8844f569cba))


### Features

* **ew:** deploy popover with preview/publish status ([#1197](https://github.com/adobe/da-nx/issues/1197)) ([a914ea7](https://github.com/adobe/da-nx/commit/a914ea795eb7b7490ff3056c5ba29d504a1e1646))

# Changelog

## 2026-09-25

### Editor toggle follows the active editor route

The header switch shows on for `/canvas` and off for `/edit`, regardless of
the stored user flag. A click derives the next preference from the current
route, so manually opening `/canvas` while opted out still switches directly
back to `/edit`. Navigation alone does not change the stored preference.

## 2026-09-24

### Editor toggle in the header on both editor routes

The nav-injected `nx-editortoggle` now renders on `/edit` and `/canvas`.
Removed the duplicate profile-menu variant and its styles; the header
instance still handles the one-time welcome and switch-back prompts.
Added route-visibility tests.

## 2026-10-02

### Chat message send RUM

Record valid DA Agent and Coworker submissions as `click` checkpoints with
`source: chat-submit` and harness-specific send-button targets. Coverage includes
button and Enter submissions, excluding empty submissions and stop actions.
Focused send-RUM tests and lint passed.

## 2026-09-23

### nx/public/plugins/quick-edit/selection.test.js — prose-editable click coverage

- Added regression coverage for prose-editable clicks outside and inside a block
- Kept image-click coverage alongside the new prose-editable cases
- Full test suite passes; lint still reports the existing console warnings in `nx/blocks/loc/connectors/glaas/multimodalApi.js` and `nx/public/plugins/quick-edit/src/comments/render.js`

### nx2/utils/api.js — scope `referrerPolicy: unsafe-url` to HLX_ADMIN/AEM_API

`daFetch` set `opts.referrerPolicy = 'unsafe-url'` unconditionally on every
request, leaking the full referrer URL (including path) to any origin it
talks to. Scoped it to only fire for `HLX_ADMIN`/`AEM_API` origins — the same
condition already used to decide whether to attach
`x-content-source-authorization` — via a shared `isPrivilegedOrigin` check.
Added fetch-mock + test coverage (`nx2/test/mocks/fetch.js` now records
`referrerPolicy`; two new cases in `test/nx2/utils/api.test.js`).

## 2026-09-21

### nx/blocks/loc/views/translate — loading spinners + Copy all visibility (smartling-split-6-loading-spinners, #709)

- Added spinners to Connect/Translate all/Get status/Cancel project/Cancel lang/Copy all buttons, disabled while their action is in flight
- Fixed pre-existing bug where `_sendAllBusy` wasn't declared reactive
- Hide "Copy all" once every language has finished copying (new `incompleteCopyLangs` getter)

## 2026-09-17

### nx/blocks/loc/connectors/globallink — GlobalLink translation connector (#689)

- Added GlobalLink connector: `connect`/`sendAllLanguages`/`getStatusAll`/`saveItems`/`cancelTranslation`
- Requests routed through the DA_TRANSLATE proxy; auth via shared `loc/utils/auth.js`
- Source documents uploaded as a single zip; dynamic per-submission batch names
- Targets matched to DA urls by `documentId`; paginated target listing
- `saveItems` downloads bounded by a concurrency cap
- Status checks skip already complete/cancelled languages; targets marked delivered after save
- Tracks every submission id a project spans when GlobalLink splits an upload across multiple submissions; status, save, download, and cancel all act across every submission
- Added full test coverage for the connector

## 2026-09-16

### ew-actions preflight gate — review feedback (#735) + merge with main

Addressed mhaack's review on the enforce-preflight-before-publish PR, and
merged main into `pflight`.

- **Fail-open on config error stays** (`_checkEnforcePreflight`): `enforcePreflight`
  is opt-in per site, so a transient DA config-read failure must not block
  publish for every site that never enabled it. Kept fail-open but now
  `console.warn`s instead of silently swallowing.
- **Preflight failure/timeout now surfaces a dialog** instead of a silent
  `_busy` reset. Extracted `_showActionError(action, message)` (shared with the
  forceSave failure path); distinguishes timeout ("did not finish in time")
  from failure ("found issues").
- **`disconnectedCallback` cancels a pending `requestPreflight`** via a stashed
  `_cancelPreflight`, so its document listener + 60s timer don't linger on a
  detached instance.
- **Merge conflict note:** main's #666 added `editor.hidePublish`. Folded it
  into the `menuItems` builder (hide removes the Publish item; preflight
  decorates it with a status dot — hide wins when both apply). **Dropped main's
  cache-bust unit tests** — they exercise `_ensureCacheBust`/`_cacheBust`, which
  don't exist on main (a static `sidekickCacheBust` import replaced them), so
  those tests already fail on main.
- Open: branch not yet pushed; da-live #1325 still depends on this landing on
  da-nx `main` first (see PR description).

## 2026-09-16

### nx/blocks/loc/connectors/trados — retry/401 recovery + error surfacing (trados-connector-resilience, stacked on trados-connector-fixes)

- Route all Trados API calls through `fetchWithRetry` (shared with Smartling/Lionbridge) for backoff on transient failures and reactive re-auth on a 401
- Surface a `sendMessage` error instead of failing silently: failed uploads, a failed status-check fetch, and failed downloads/missing target files in `saveItems`

## 2026-09-16

### nx/blocks/loc/connectors/trados/index.js — getStatusAll bug fixes (trados-connector-fixes)

- Skip languages already `complete`/`cancelled` when polling status, so Trados's indefinitely-reported completed tasks no longer trigger a re-save or un-cancel
- Paginate the tasks/target-files/custom-field-definitions list fetches (`fetchAllPages`) via the real API's `skip`/`top` params — an initial version used `offset`/`limit`, which Trados silently ignores, so it never actually paginated; caught via live validation against a real project

## 2026-09-16

### nx2/blocks/chat-ao — Experience Context rename

Updated the Coworker chat dropdown label from **Manage Enterprise Context** to
**Manage Experience Context** and changed its Experience Hub destination to
`https://experience.adobe.com/#/experiencemanager/experience-context`. Internal
constants and menu IDs remain unchanged for compatibility. Added focused
coverage for the visible label and canonical URL.

## 2026-09-15

### Revert Slack PR ticker runner to `ubuntu-latest`

- `.github/workflows/slack-pr-ticker.yml`: the `notify` job `runs-on` reverted from `gh-hosted` back to `ubuntu-latest`.

## 2026-09-14

### nx2/utils/api.js — cross-backend copy/move (#731)

Copying a file between two sites on different backends (DA storage vs the hlx6
source bus) silently failed — e.g. a PDF from a legacy DA site pasted into an
hlx6 site. `source.copy`/`move` picked the backend from the *source* site
(`withArgs` derives org/site from the first arg — the source path), so a
legacy-source copy always POSTed to `admin.da.live` even when the destination
was hlx6. The bytes never reached the hlx6 backend; da-list's optimistic UI
showed the row (the DA copy returned ok), but it couldn't preview and vanished
on reload.

Fixed by routing on both ends: `copy` now also resolves the destination's
org/site (`fromPath(destination)`) and its hlx6 status. Server-side copy only
works within a single site (the hlx6 source-bus PUT is scoped to one site — its
`?source=` can't reference another — and the DA `/copy` endpoint is keyed to one
org/site), so a *cross-site* copy that touches hlx6 (a different hlx6 site, or
across the DA/hlx6 backends) can't use it. In that case `copy` streams the bytes
— `source.get` from the source, then `source.save` to the destination's source
bus. Every tree file goes through `save`, docs and standalone assets alike
(PDFs/images are served from their source path — the `/media` content-addressed
store is only for images embedded *inside* documents, not standalone files; an
earlier draft wrongly routed non-docs through `uploadMedia`, which is why PDFs
landed in the wrong place).

Because the write is a POST (not the server-side `?source=` PUT), the
destination's ingestion re-imports embedded media — but only if it can fetch it.
A doc's `media_` references are relative, so after the hop they'd resolve against
the *destination* and 404. So for HTML, `copy` first rewrites relative `media_`
refs (src/href/srcset) to absolute URLs on the *source's* content origin
(`absolutizeMediaRefs`) — `DA_CONTENT` (content.da.live) for a DA source,
`https://main--{site}--{org}.aem.page` for an hlx6 source — resolved against the
source doc's URL; the destination POST then fetches and re-hosts them into its
own media bus. Already-absolute URLs and non-`media_` links are left untouched.

`move` emulates as copy + delete of the original whenever hlx6 is involved on
either side (reusing copy's path), failing safe — the original is only deleted
after a successful copy. Same-site copies/moves, and DA-to-DA cross-site (still
server-side `/copy`), are unchanged.

Relies on callers passing a full `/org/site/...` destination — verified for all
da-live callers (paste, rename, trash-move), so no da-live change was needed.
Not covered: cross-site *folder* copy (the source GET has no file body, so it
fails non-ok rather than recursing) — a separate follow-up. Tests: cross-backend
copy both directions, cross-site hlx6→hlx6 (asset + doc), media_ ref rewriting
(DA + hlx6 source), the read-failure guard, and cross-backend move
(copy-then-delete + fail-safe). ESLint still can't run (pre-existing v8/v9
flat-config mismatch); full api.test.js suite (133) passes.

## 2026-09-11

### ci — Slack PR ticker uses the supported gh-hosted runner

Org runners no longer allow `ubuntu-latest`; switched
`.github/workflows/slack-pr-ticker.yml` to `runs-on: gh-hosted` (smallest
supported label). Other workflows still on `ubuntu-latest` — separate change.

## 2026-09-07

### quick-edit — stop RELOAD storms from cross-block index drift

Debugged via da-live's `ew-editor-doc` collab-diagnostics branch (multi-user
test showed a collaborator's continuous edits pegging the main thread for
5-6s at a stretch, blocking local typing). Root cause traced to
`nx/public/plugins/quick-edit/src/prose.js`'s `createEditor`: it looked up
its target block by an exact `data-prose-index` match, but that index is a
global ProseMirror position — any edit *before* a block shifts it.
`handleTransaction` already re-shifts every other block's index for edits
inside an already-open mini-editor (`updateInstrumentation`), but
`createEditor` — the path taken the first time a block is touched by a
*remote* edit — never did, so the first remote edit to any not-yet-opened
block left every later block's cached index stale. Eventually some block's
`SET_EDITOR_STATE` arrived with a `cursorOffset` matching nothing, and the
portal gave up and asked the host to `RELOAD` (full body resend), which the
host answered unconditionally — no debounce — so a sustained editing burst
from one collaborator could retrigger this indefinitely.

Fixed `createEditor` to fall back to `findTextBlock`'s existing
nearest-indexed-block lookup (`dom-index.js`) instead of giving up — the same
drift-tolerant match `findImageAtProseIndex` already relies on for images.
Added an `exclude` param to `findTextBlock`/`findNearestIndexed` so the
fallback can't resolve to (and destructively replace) a *different* block's
already-open `.prosemirror-editor`; the remote-cursor collaborator badge is
now only copied across on an exact match, not the fallback, so it can't get
misattributed to the wrong paragraph. Da-live also got a `quick-edit-controller.js`
RELOAD-coalescing debounce (150ms) as a stopgap while this was tracked down;
kept, since it's still a legitimate backstop.

Verified via a two-browser test (da-nx files served through Chrome local
overrides): the RELOAD storm is gone under sustained multi-user editing.

Review follow-ups: normalized `cursorOffset` to `Number` in `createEditor` so
the exact-match badge gate can't silently fail on a string, and added unit
tests for `findTextBlock`'s exclude + nearest-block fallback.

### nx2/blocks/editortoggle — stop implicit `nx2:ew-user-enabled` writes on navigation

`connectedCallback` used to reconcile the persisted `nx2:ew-user-enabled` flag
to whatever path the toggle happened to mount on (`/canvas` → true, `/edit` →
false) any time the component loaded — not just on a genuine bookmark/typed-URL
landing as the comment claimed. Since the flag is a single global localStorage
key (not scoped per org/site), and `/edit` vs `/canvas` routing is actually
decided per-site via `editor.path` config (`docs/workspace.md`), simply opening
a doc on one EW-enabled site would silently opt the browser into New
Authoring globally, on every other site, with no user interaction.

Fixed: the flag is now written only by an explicit click on the toggle
(`_toggle()`). Replaced the reconciliation block with
`_redirectToCanvasIfNeeded()`: on `/canvas` it's a no-op (nothing read or
written); on `/edit` it redirects to `/canvas` if either the site-level
`ew.enabled` flag or the user flag is on (site flag wins/ignores the user
flag, matching the "site config forces canvas" rule in `docs/workspace.md`),
otherwise stays on `/edit`. Called once synchronously in `connectedCallback`
(handles the user-flag case) and again from `_onHashState` once the async
site-level check resolves (handles the site-forced case). This supersedes the
2026-09-02 fix below: that one kept /edit from clearing the flag by hiding the
toolbar switch instead, but left the user stranded on /edit despite having
opted into canvas — now /edit redirects to canvas in that case instead, which
also fixes adobe/da-live#1289. `render()` is back to the plain path-based
visibility check (toolbar on /edit, menu on /canvas); the flag-based
`showMenu`/`showToolbar` split from 2026-09-02 no longer applies. No test
coverage existed for this component before or after — an end-to-end test
covering the toggle-on/welcome-dialog/toggle-off/redirect flow (working title
"usertoggle") is planned for a follow-up PR once e2e infra (Playwright, not
yet on this branch — exists only on the unmerged `feat/e2e-setup` branch) is
sorted out, including what site/page to run it against.

## 2026-09-02

### nx2 editortoggle — stop clearing the flag when Sidekick lands on /edit

Fixes adobe/da-live#1289. `connectedCallback`'s implicit-choice sync treated
any direct landing on `/edit` as opting out, clearing `nx2:ew-user-enabled`
even when Sidekick's Edit button (not the user) put you there. Now only the
`/canvas` → on-sync remains; the toolbar switch hides itself on `/edit` when
the flag is already on instead of clearing it, and the profile-menu switch
renders anywhere the flag is on so there's still a way to turn it off.
Superseded by the 2026-09-07 entry above.

## 2026-08-27

### Standalone quick-edit — authenticate before embedding preview

Replaced the unauthenticated top-level redirect from `aem.page` to
`preview.da.live` with a standalone shell flow. The existing quick-edit portal
first obtains the preview cookie, after which the shell embeds the authenticated
preview page with `controller=parent` and relays the unchanged quick-edit
protocol between the two frames. The da-live Canvas host remains unchanged.

## 2026-08-25

### nx2 editortoggle — label copy update

Updated `nx2/blocks/editortoggle/editortoggle.js` toggle label text from **"New editor"** to **"New Authoring"** so both the opt-in toggle and the switch-back context use the same updated wording.
Also updated the switch-back feedback modal title in `nx2/blocks/editortoggle/switchback-dialog.js` from **"Help us improve the new editor"** to **"Help us improve the new authoring experience"**.
Matched the profile-menu toggle hover state to the surrounding menu buttons in `nx2/blocks/editortoggle/editortoggle.css`, including blue text, background, and full-width separators.
Added matching 0.2s transitions for the toggle row and separator expansion animation.

## 2026-08-26

### nx2/blocks/chat-ao — update Coworker destinations

Replaced the retired `coworker.experience.adobe.io` skills and chat URLs with
their Experience Cloud routes. Capabilities now opens
`https://experience.adobe.com/#/coworker/customizations`; continuing an episode
opens `https://experience.adobe.com/#/coworker/{episodeId}`.

### nx2/blocks/chat-ao — PR CSS cleanup

Removed the unused `button.action-btn` rule and split the malformed
`max-height`/`border-left` declaration in the tool-call detail styles.

### nx2/blocks/chat-ao — contain background request failures

Made session warming catch both HTTP and WebSocket failures, and explicitly
consumed rejected background episode-list refreshes. Added controller tests for
both rejection paths.

### nx2/blocks/chat-ao — scope skills cache by IMS tenant

Replaced the manifest-only skills cache with tenant-specific localStorage keys
derived from AO's `x-tenant-id`. Cache hydration now waits for IMS context,
preventing one organization from rendering another's cached skills. Added
cross-tenant utility tests and controller cache-hydration coverage.

## 2026-08-25

### nx2/utils/api.js — hlx6 rename/move via copy + delete (#687)

The source bus has no move operation, so `source.move` on hlx6 (used by da-live's
rename) failed. Reimplemented the hlx6 branch as `source.copy` then `source.delete`
of the original, reusing the sibling methods (same delegation pattern as
`save`→`_saveHlx6`). This also inherits copy's `/org/site/` destination-prefix
stripping, which the old inline move branch was missing. Fails safe: if the copy is
not ok, it returns that response and never deletes. Legacy (hlx5) `${DA_ADMIN}/move`
path unchanged. Tests: hlx6 move now asserts copy-then-delete, plus a failure-path
test asserting no DELETE when the copy fails.

## 2026-08-19

### nx2 — restore lazy-loaded RUM (regression from nx1)

nx1 lazy-loaded `deps/rum.js` at the tail of `loadArea` (via `scripts/lazy.js`); nx2 dropped it. Restored:

- Copied `deps/rum.js` (vendored helix `sampleRUM`) into `nx2/deps/`.
- Added `scripts/lazy.js` (self-invoking, like nx1): holds `rumWC` (RUM click tracking for `[data-rum]` web components) + a `loadLazy` IIFE that imports `../deps/rum.js`, calls `sampleRUM()`, and registers `rumWC` after 3s.
- `nx.js` does `if (isDoc) import('./lazy.js')` **after the section loop** for every doc, matching nx1's post-loop timing. To reach that point on non-app-frame / no-nav pages, the `idx === 0` header setup was extracted into `loadHeader(isSession)`; its `return true` (the old early `return`s) now `break`s the loop instead of returning from `loadArea`, so section-loading semantics are unchanged but control still falls through to the lazy import.
- nx2 has no `[data-rum]` elements yet, so `rumWC` is currently a no-op — kept for parity/forward-compat.

## 2026-08-14

### editortoggle — UI + first-time/switch-back tracking (stacked on ew-user-flag)

The editor-toggle UI and its one-time guidance flows, stacked on top of the `ew-user-flag` branch (which owns the core `isEWUserEnabled` / `setEWUserEnabled` / `isEWEnabled` short-circuit logic). This branch consumes that flag; it does not define it.

- **`nx2/blocks/editortoggle/`**: `<nx-editortoggle>` Lit element — a `role="switch"` "New editor" toggle. Reflected `variant` prop: `toolbar` (default, renders only on `/edit`) and `menu` (renders only on `/canvas`). `_toggle()` calls `setEWUserEnabled`, then swaps `/edit` ↔ `/canvas` preserving `search`+`hash` (or reloads). `connectedCallback` reconciles the persisted flag to the pathname on direct/bookmarked landings, and scopes rendering to `EDITOR_PATHS` only.
- **Placement**: `nav.js` TEMP-injects the toolbar toggle into the action `<ul>` (strip once the nav fragment carries its own `<li>`); `profile.js` drops `<nx-editortoggle variant="menu">` into the profile popover for `/canvas`.
- **First-time tracking (welcome guide)**: `armEwWelcome()` / `isEwWelcomePending()` / `consumeEwWelcome()` over `nx2:ew-welcome-pending` + `nx2:ew-welcome-seen` (armed at toggle-on, first-time-only). `welcome-dialog.js` (`nx-ew-welcome-dialog`) loads `/nx/fragments/guides/welcome` and shows once on `/canvas`.
- **Switch-back tracking (feedback)**: `armEwSwitchbackFeedback()` / `isEwSwitchbackPending()` / `consumeEwSwitchback()` over `nx2:ew-switchback-pending` + `nx2:ew-switchback-seen`, armed on toggle-off, shown once on `/edit`. `switchback-dialog.js` POSTs to `DA_FEEDBACK` with `category: 'Editor switch-back'`.
- These tracking flags all live in `ewFlags.js` alongside the inherited core logic; tests for them are in `ewFlags.test.js` (welcome + switch-back describe blocks). The double-fire guard keeps welcome/switch-back firing from the toolbar instance only.

## 2026-08-14

### nx2/utils/ewFlags.js — user-level Experience Workspace opt-in

Core logic split out of the `editortoggle` work so it can land on its own. Adds a browser-scoped opt-in to the new (canvas) editor that mirrors the site-level `ew.enabled` flag, letting individual users preview EW on sites that haven't been switched over yet.

- New `EW_USER_KEY = 'nx2:ew-user-enabled'` in localStorage, with `isEWUserEnabled()` / `setEWUserEnabled(bool)` accessors (both storage-safe — `isEWUserEnabled` returns `false` and `setEWUserEnabled` no-ops when storage is unavailable).
- Split the old site-only check into `isEWEnabledBySite({ org, site })`, and made `isEWEnabled({ org, site })` short-circuit to `true` when the user override is on — so `da-browse`'s existing `isEWEnabled` call site opts the user into the new editor with zero changes there. The short-circuit intentionally runs before the `fetchDaConfigs` network call.
- `?ew` query-param seeding, mirroring da-live's `?da-admin` pattern (`blocks/shared/constants.js` `getDaEnv`): `isEWUserEnabled()` reads `?ew` from the URL and persists it before returning — `?ew=true` opts in, `?ew=false`/`?ew=reset` opts out — so the choice survives navigations that drop the param. `isEWUserEnabled(location?)` takes an injectable `location` for testing; `syncEWUserFromQuery` is the private read-through helper.
- `isEwChatDisabled` / `isCoworkerEnabled` stay site-only on purpose.
- Tests in `nx2/test/unit/nx/utils/ewFlags.test.js`: default state, set/unset roundtrip, the user-override short circuit in `isEWEnabled` (uses a bogus org/site so an accidental network call would surface as a rejection, not a false positive), and `?ew=true`/`false`/`reset`/absent query-param seeding.

The toggle UI, welcome guide, and switch-back feedback prompt that consume this flag live on the stacked `editortoggle` branch.

## 2026-08-07

### nx2/utils/api.js — remove stage-content.da.live rewrite workaround

`80f9db79` removed the `content.da.live` → `stage-content.da.live` contentUrl rewrite from `source.uploadMedia`'s non-hlx6 branch (added `3300b1ee`/`3070fa63`, see `2026-08-06` below), plus its three dedicated tests. Server-side fix landed on stage-admin.da.live — it now returns the correct content host directly, so the client-side rewrite is no longer needed. This makes bug fix #2 in the `2026-08-06` entry below (the body-stream-already-read fix) moot: it only mattered inside the now-deleted rewrite branch.

## 2026-08-06

### nx2/utils/api.js — tests for `source.uploadMedia`, plus two bug fixes found while writing them

Added test coverage for the new `source.uploadMedia({ org, site, path, body })` method (added in `3300b1ee`, "feat: add media upload api"): legacy delegation to `_saveDA` as FormData, the stage `content.da.live` → `stage-content.da.live` contentUrl rewrite, hlx6 POSTs to the AEM media route with the correct `content-type` header, `contentUrl` prefix-stripping against the site's `aem.page` origin, non-ok passthrough for both branches, and the `/org/site/path` string call form. 11 new tests in `test/nx2/utils/api.test.js`.

Two bugs surfaced while writing the tests (both fixed, confirmed with the author):
1. The non-hlx6 branch fell through to the hlx6 media POST whenever `DA_ADMIN` wasn't exactly `'https://stage-admin.da.live'` — i.e. for any ordinary non-hlx6 site in most environments, `uploadMedia` made a second, unintended request to the hlx6-only endpoint after `_saveDA` had already completed. Fixed by returning after the `_saveDA` call unconditionally.
2. In this repo's test/dev env `DA_ADMIN` *is* `'https://stage-admin.da.live'`, so the stage-content rewrite branch always runs for non-hlx6 uploads. When the returned `contentUrl`'s host wasn't `content.da.live` (no rewrite needed), the code had already consumed the response body via `resp.json()` and then returned that same (now-drained) `Response` — any caller subsequently calling `resp.json()` would get a "body stream already read" error. Fixed by always returning `adaptJsonResponse(resp, json)` in that branch, rewritten or not, so callers get a fresh readable response either way.

## 2026-07-30

### nx2/utils/api.js — normalize hlx6 `source.save` response to `{ source: { contentUrl } }` (#631)

The hlx6 source-bus save endpoint (`${AEM_API}/{org}/sites/{site}/source{path}`) returns a **200 with an empty body**, whereas DA returns `{ source: { contentUrl } }`. da-live's image-upload plugin (`blocks/edit/prose/plugins/imageDrop.js`) calls `resp.json()` on the save result and reads `json.source.contentUrl`; on hlx6 the empty body made `resp.json()` throw `SyntaxError: Unexpected end of JSON input`. Because the caller is an un-awaited async fn, the throw became an unhandled rejection and the FPO-placeholder → real-image swap never ran — the placeholder stuck around and published with a stale hlx5 fragment, so preview couldn't find the image.

Fix: on a successful hlx6 save, shadow the Response's `json()` (new `withSourceJson` helper) so it resolves to `{ source: { contentUrl } }` with `contentUrl` = the source URL just written (`${AEM_API}/{org}/sites/{site}/source{path}`). Non-ok responses pass through untouched so callers' error handling is unchanged. Only `imageDrop.js` reads the save body — every other da-live `source.save` consumer checks `resp.ok` only — so the change is contained. Updated `nx2/utils/api.md`; added two tests.

## 2026-07-23

### nx2/utils/api.js — org-level listing merges DA-legacy and hlx6 source-bus sites (da-live#1169)

`source.list({ org })` (no `site`) previously only queried `${DA_ADMIN}/list/{org}`, so hlx6-upgraded sites were invisible in org-level listings. Now, when `site` is omitted, it fires both the DA-legacy list and `org.listSites({ org })` in parallel, normalizes each via `hlx6ToDaList`, and dedupes the combined items by `name` (legacy entry wins on a name collision). `ok` is true if either call succeeds, so a 404 from either side (non-migrated org, or an org with no legacy DA content) doesn't blank out the other's results. Only DA returns a `continuationToken` — hlx6 has no pagination — so `org.listSites` is only queried on the first page (`continuationToken` absent); later pages skip it entirely instead of redundantly re-merging the same unpaginated site list each time (caught in review).

Also fixed `org.listSites`: was hitting the wrong (unused/stubbed) endpoint `${AEM_API}/{org}/sites`; corrected to `${AEM_API}/{org}/source/` per the source-bus API.

New internal helpers `parseListItems` (ok-check + parse-or-`[]`) and `dedupeByName`, alongside `hlx6ToDaList`. Updated `api.d.ts`/`api.md` accordingly. Consumers in `da-live` (`da-sites.js`/`da-list.js`) and its `test/fixtures/nx2/utils/api.js` mirror need no da-nx-side change but should be synced manually — out of scope for this repo.

**Test-suite flake fixed in passing:** `test/nx2/utils/api.test.js`'s outer `beforeEach` did a blanket `localStorage.removeItem('hlx6-upgrade')`. Since `tree.test.js` seeds the same shared-origin key for its own hlx6 tests, and wtr runs test files concurrently (`--concurrent-browsers 4`) with a shared localStorage, this occasionally wiped `tree.test.js`'s seeded entry mid-run, causing intermittent unrelated failures. Removed the clear — every `org`/`site` pair in `api.test.js` already comes from a randomized `uniq()` helper, so the blanket clear was never actually load-bearing.

## 2026-07-14

### nx2/styles/styles.css — pin to light mode

Changed `:root { color-scheme: light dark; }` → `color-scheme: light;` and `.dark-scheme { color-scheme: dark; }` → `color-scheme: light;`. Matches nx1 (`nexter.css`) which pins `:root` to light, and da-live browse which forces both `.light-scheme` and `.dark-scheme` to `color-scheme: light` so the profile toggle can't override.

## 2026-07-09

### nx/blocks/secure-org — migrate secure-org block to nx2

Added `'secure-org'` to `NX_BLOCKS` in `nx2/scripts/nx.js`. Block stays in `nx/blocks/secure-org/` per migration convention.

Import updates in `secure-org.js`:
- Dropped `getConfig` from nexter.js; icon URLs built via `new URL('../../public/icons/...', import.meta.url).href` (icons live only in nx1)
- `../../utils/ims.js` `loadIms` → `../../../nx2/utils/ims.js`
- `../../utils/styles.js` default `getStyle` → `{ loadStyle }` from `../../../nx2/utils/utils.js`
- `../../utils/svg.js` `getSvg` → default `loadIcons` from `../../../nx2/utils/svg.js`

Import updates in `utils.js`:
- `../../public/utils/constants.js` (DA_ORIGIN) → `../../../nx2/public/utils/constants.js`
- `../../utils/daFetch.js` (daFetch) → `../../../nx2/utils/api.js`; call site updated from positional `daFetch(url, opts)` to destructured `daFetch({ url, opts })`

CSS variables in `secure-org.css`:
- `--grid-container-width` → `--se-grid-container-width` with nx1 fallback
- `--spacing-800` → `--s2-spacing-800` with nx1 fallback

Verified live at `/apps/sandbox?nx=local` — block renders correctly (nx-path input, orange warning alert with AlertDiamond icon), no console errors.

### nx/blocks/bulk — migrate bulk operations block to nx2

Added `'bulk'` to `NX_BLOCKS` in `nx2/scripts/nx.js`. Block stays in `nx/blocks/bulk/` per migration convention.

Import updates in `bulk.js`:
- `../../deps/lit/lit-core.min.js` → `da-lit`
- Dropped `getConfig` from nexter.js; icon URL built via `new URL('../../img/icons/...', import.meta.url).href` (icon only exists in nx1)
- `../../public/utils/tree.js` → `../../../nx2/public/utils/tree.js` (Queue)
- `../../utils/svg.js` `getSvg` → `../../../nx2/utils/svg.js` default `loadIcons` (compatible `{ paths } → Promise<svg[]>` signature)
- `../../utils/styles.js` default `getStyle` → `{ loadStyle }` from `../../../nx2/utils/utils.js`

Import updates in `index.js`:
- `../../public/utils/getExt.js` → `../../../nx2/public/utils/getExt.js`
- `../../utils/daFetch.js` → `../../../nx2/utils/api.js`
- `../../public/utils/constants.js` → `../../../nx2/public/utils/constants.js`
- **API signature change:** nx2's `daFetch` uses destructured args, so `daFetch(url, opts)` → `daFetch({ url, opts })`

CSS variables in `bulk.css` mapped to nx2-first-nx1-fallback:
- `--grid-container-width` → `--se-grid-container-width`
- `--spacing-*` → `--s2-spacing-*`
- `--body-font-family` → `--s2-font-family`
- `--s2-radius-100` → `--s2-corner-radius-500`
- `--s2-font-size-600` (31px) → `--s2-heading-size-xl` (36px, closest available)

### nx/blocks/tree/tree.js — migrate tree block to nx2

Added `'tree'` to `NX_BLOCKS` in `nx2/scripts/nx.js` so the block always loads from `/nx/blocks`.

Updated imports in `nx/blocks/tree/tree.js` to nx2 equivalents (block stays in place per migration convention):
- `../../deps/lit/lit-core.min.js` → `da-lit` (importmap)
- `../../scripts/nexter.js` → `../../../nx2/scripts/nx.js` (for `getConfig`)
- `../../public/utils/tree.js` → `../../../nx2/public/utils/tree.js` (for `crawl`)
- `../../utils/styles.js` (default `getStyle`) → `{ loadStyle }` from `../../../nx2/utils/utils.js`

## 2026-06-26

### nx2/blocks/chat/chat.js — skill selection preserves pending attachments (feat/da-skill-attachment-fix)

`_onSlashSelect()` was calling `sendMessage(message, [], { requestedSkills: [skillId] })`, discarding any pending file pills in `this._items`. Fixed by mirroring `_submit()`'s attachment-building logic: split `this._items` into `fileItems` (truthy `dataBase64`) and `contextItems`, build the `attachments` array with the same field/sizeBytes pattern, revoke thumbnail object URLs, clear `this._items`, then pass `{ requestedSkills: [skillId], attachments }` and `contextItems` to `sendMessage`.

Post-review follow-up (fe049a9b):
- Extracted `_buildAttachmentPayload(items)` shared by both `_submit` and `_onSlashSelect`
- Moved `this._items = []` to after `sendMessage` call (was before, losing attachments on throw)
- Guard `attachments` key: only spread into opts when `attachments.length > 0`
- Read `this._items` once into local `const items` before filter calls
- Renamed loop variable `i` → `item` in `_onSlashSelect` callbacks
- Added regression tests in `test/nx2/blocks/chat/chat.test.js` (8 tests, all pass)

## 2026-06-25

### exp block — fix IMS timeout, restore SL typography

The iframe palette failed with `Error: IMS timeout` from `nx2/utils/ims.js` on `?nx=nx2-exp` URLs. Root cause: da-live's `/plugins/exp` page lacks a `<meta name="nxver">`, so the iframe boots in **nx1 mode** — `nxJS = '/scripts/nexter.js'`, `getNx()` returns `…/nx` (not `…/nx2`), and da-live's `initIms()` imports `nx/utils/ims.js`. But this branch's `nx/blocks/exp/exp.js` statically imports `nx2/blocks/profile/profile.js`, which statically imports `nx2/utils/ims.js`. Two `loadIms` modules in the same window, each with its own memoization, each tries to bootstrap imslib independently — first one wins; the second's `onReady` is never re-fired (imslib reads `window.adobeid` once at load time), and we time out.

Fix in `nx/public/plugins/exp/exp.js`: append `&nxver=2` to the iframe `src`. da-live then boots the iframe in nx2 mode, loads `nx2/utils/ims.js` for `initIms`, and shares memoization with exp's statics. Single setup, single bootstrap. (Applied to both the `main` and branched URLs so the fix holds once the migration lands on main.)

Other changes needed to support exp on nx2 profile:
- `nx/blocks/exp/exp.js`: swapped `'../profile/profile.js'` → `'../../../nx2/blocks/profile/profile.js'` so exp shares the nx2 ims memoization with da-live's `initIms` (now also nx2 thanks to the `nxver=2` flip above).
- `nx2/blocks/profile/profile.js`: `handleLoaded` now also dispatches `CustomEvent('loaded', { detail: this._ims, bubbles, composed })`, matching the nx1 contract that exp's `@loaded=${this.handleProfileLoad}` listens for.
- `nx/blocks/exp/exp.js`: adopt the SL stylesheet on `document` as well as the shadow root. SL targets `:root`, which doesn't match inside a shadow tree, so without document adoption the `--s2-*` custom-property cascade was never set up and typography (e.g. the "Edit experiment" heading, the slider's `%` label) fell back to browser defaults. nx1 got this for free because the previous `loadStyle` had a document-level side effect; nx2's `loadStyle` returns a constructable sheet only.
- `nx2/scripts/nx.js` `loc()`: `strings.get(key) ?? key` → `strings?.get(key) ?? key`. Latent bug — when `getConfig()` returns the `{ error }` stub (config not set yet), `strings` is undefined and the throw masked the design-intended `?? key` fallback.

Things that looked load-bearing during investigation but weren't (all reverted once the iframe-mode mismatch was identified):
- Short-circuit / "reuse existing `window.adobeIMS`" in `nx2/utils/ims.js` `setup()` — only needed when two `loadIms` modules race against the same imslib, which the `nxver=2` flip prevents.
- `loginPopup` / `modalMode` plumbing in `loadIms`.
- Async setup + per-call `resolveNxConfig()` re-read.
- `IMS_TIMEOUT` bump to 15s.
- Defensive `config.log` / `_ims` guards in `nx2/blocks/profile/profile.js`.

### exp block — completed nx2 migration (importer pattern)

Block stays under `nx/blocks/exp/`; all nx2 API imports use relative paths into `nx2/`.

- `nx/blocks/exp/exp.js`: removed nx1 `loadStyle` (nexter.js) and `getStyle` (utils/styles.js); imports `loadStyle` from `nx2/utils/utils.js`; SL components updated to `nx2/public/sl/components.js`; dropped document-level `loadStyle` side effect (nx2 version returns constructable sheet directly).
- `nx/blocks/exp/views/edit.js`: removed `getConfig` from nx1 `nexter.js` (returns `{ error }` in nx2 context since nx1 config is never initialized); replaced `nxBase` with `new URL(import.meta.url).origin + '/nx'` pattern; switched to nx2 `loadStyle`.
- All other views (`actions`, `dialog`, `login`, `new`, `view`): `getStyle` (nx1) → `loadStyle` from `nx2/utils/utils.js`.

Previously done (2026-06-24):
- `nx2/scripts/nx.js`: added `'exp'` to `NX_BLOCKS`.
- `nx/blocks/exp/utils.js`: `DA_ORIGIN` → `DA_ADMIN`, `AEM_ORIGIN` → `HLX_ADMIN`, `loadIms` → `nx2/utils/ims.js`.

## 2026-06-23

### nx2/blocks/shared/dialog — configurable panel sizing (dialog-css-vars branch)

Exposes four CSS custom properties on `.panel` so consumers can resize the dialog without forking it:

- `--nx-dialog-min-width` (default `400px`)
- `--nx-dialog-max-width` (default `480px`)
- `--nx-dialog-max-height` (default `90vh` / `90dvh`)
- `--nx-dialog-padding` (default `var(--s2-spacing-500)`)

Values stay clamped to the viewport via the existing `min(<custom>, calc(100vw - 2 * --s2-spacing-500))` envelope, so a too-large custom value won't overflow. Purely additive — existing usage of `<nx-dialog>` is unchanged (each fallback in the `var()` call matches the previous literal).

Driving use case is da-live's new EW block library modal, which needs a ~960px wide 2-column tree+preview layout that the previous fixed 480px cap couldn't accommodate.

## 2026-05-28

### nx2/utils/api.js — consistency refactor (api-refactor branch)

Method-name + arg-shape alignment across the public surface, plus a return-shape simplification.

**Renames** (object-form arg names unchanged otherwise):
- `source.load` → `source.get`
- `source.save({ data })` → `source.save({ body })`
- `config.put` → `config.save`
- `snapshot.update` → `snapshot.save` (aligns with AEM's documented `createSnapshot` upsert)
- `wrapActionResp` removed; `HLX6_ONLY` constant kept (still used by `config.getAggregated`).

**Return-shape unification:** every namespace method now returns a raw augmented `Response` except `source.list` (which legitimately merges body + header continuation token + normalized items). Concrete changes:
- `source.delete/copy/move` no longer wrap into `{ ok, status }`.
- `source.getMetadata` returns `Response` directly; caller reads `resp.headers`.
- `status.get` returns `Response` (was: parsed JSON | undefined).
- `aem.*` drops the `returnJson` flag and the `204 → { ok, status: 204 }` wrapper on `unPreview` / `unPublish`. `callPath` no longer parses JSON.

**Opt-in unwrappers added:** `asJson` / `asText`. Both return `{ ok, data, status, error }` where `data` is parsed (populated on non-ok when the body parses — matches axios), `status` is the HTTP code, `error` is one of `'no-response' | 'not-ok' | 'parse-failed'` or `null`. Considered `asOk` and dropped it — `const { ok } = await foo()` is the same length.

**Other fixes:**
- `snapshot.addPath` / `snapshot.removePath` auto-prepend `/` to path (latent bug: callers passing `'index.html'` would build `…/{id}index.html`). New `normalizePath` helper handles string and array forms.
- `snapshot` review action gained no new args; bulk-`removePath` `POST {paths, delete:true}` shape kept although it's not in the published AEM spec — flagged in known-issues but left alone pending verification against the server.

**File layout:** reorganized so the public namespaces are at the top in alphabetical order, then response helpers, then low-level (`daFetch` / `isHlx6` / `fromPath`), then internal helpers (constants, URL builders, `withArgs`, etc.). Internal helpers converted from arrow-consts to function declarations so hoisting lets the top-of-file exports reference them. `/* eslint-disable no-use-before-define */` at file top.

**Gotcha discovered:** `chai.deep.equal(<Response>, {...})` hangs Chrome by traversing the `body` ReadableStream. One test (`source.delete sends DELETE and returns { ok, status } on 204`) hit this when `source.delete` switched to returning a `Response`. Fix is `expect(resp.ok)` / `expect(resp.status)` separately. Worth remembering — symptoms were "wtr reports 0 passed / 0 failed, Chrome never returns results."

**Tests:** 90/90 in `test/nx2/utils/api.test.js`. Updated assertions for new shapes; dropped one `returnJson: false` test that no longer applies.

**Docs:** `api.d.ts` and `api.md` updated; new `UnwrapResult<T>` type, new return-values section, new helpers section.

**Out of scope, flagged as future work:**
- No per-call `headers` / `opts` on most methods (biggest remaining gap — blocks `If-Match` / tracing / `Accept-Language`).
- No `AbortController` signal plumbing.
- No retry on 429/5xx.
- `org.listSites` vs `source.list({ org })` naming inconsistency.
- `source.delete/copy/move` have no bulk variants (unlike `aem.*` and `snapshot.addPath/removePath`).

## 2026-05-11

### Remove `/index` stripping from `nx2/utils/utils.js`

Removed the 3-line block in `parseWindowPath` that redirected `#/org/site/path/index` → `#/org/site/path`:

```js
if (location.hash.endsWith('/index')) {
  const clean = location.hash.slice(0, -5);
  history.replaceState(null, '', clean);
}
```

**Reasoning:** `parseWindowPath` is shared by both browse and canvas. In canvas (da-live), this silently redirected hash URLs before the editor could read the path, breaking direct links to `index` files (e.g. `/canvas#/org/site/path/index`). The stripping was introduced by Claude in commit `9626865e` with no explanation — likely a browse UX convention (index ≡ directory) applied incorrectly to a shared parser. Removed from `nx2` only; `nx` is left unchanged as it's a separate code path.

## 2026-05-08

### quick-edit merge conflict

Resolved `origin/main` ↔ branch conflict in `nx/public/plugins/quick-edit/quick-edit.js`: kept a single `handleReady`, retained branch `checkDomain` + parent-controller flow, removed duplicate `checkDomain()` invocation left from the merge.

## 2026-05-06

### Phase 3 continued — chat and tool-panel moved into da-live

Moved `nx2/blocks/chat/` and `nx2/blocks/tool-panel/` from da-nx into da-live as `blocks/ew-chat/` and `blocks/ew-tool-panel/`, following the same procedure as canvas/inventory.

**What landed in da-live `ew`:**
- `blocks/ew-chat/` — full chat block with sub-components (`pills`, `prompts`, `welcome`), controller, persistence, renderers, utils
- `blocks/ew-tool-panel/` — tool panel (picker, fullsize-dialog, header actions)
- `deps/mdast/` — copied from da-nx; used by `renderers.js` for markdown rendering

**Custom element renames:**
- `nx-chat` → `ew-chat`
- `nx-tool-panel` → `ew-tool-panel`
- Internal sub-elements (`nx-chat-welcome`, `nx-chat-pills`, `nx-prompts`) kept as-is

**Import adaptations:**
- `../../utils/utils.js` → `../shared/nxutils.js` (loadStyle, hashChange, getNx, DA_ADMIN)
- `../../utils/api.js` daFetch → `../shared/utils.js` daFetch (positional signature); api.js call site updated
- `../../utils/ims.js` loadIms → `../shared/utils.js` initIms (aliased as loadIms)
- `../shared/menu/menu.js` (static) → `await import(\`\${getNx()}/blocks/shared/menu/menu.js\`)` (top-level dynamic; menu stays in shell)
- `../../shared/picker/picker.js` (static) → `await import(\`\${getNx()}/blocks/shared/picker/picker.js\`)` in prompts.js and tool-panel.js

**Icon migration applied (per feedback_icon_migration.md):**
- Removed `loadHrefSvg` / `ICONS_BASE` / `loadChatIcons` from all files
- chat.js: `ICON_SRCS` map with `/img/icons/s2-icon-*-20-n.svg` URLs; `icon()` returns `<img>` TemplateResult
- tool-panel.js: close icon now `<img src="/img/icons/s2-icon-splitright-20-n.svg">`
- CSS: `svg` selectors → `img`; removed `path { fill: ... }` rules; `/nx2/img/icons/` → `/img/icons/` (lowercase kebab); added `filter: invert(1)` on `.action-btn img` for dark-background buttons

**canvas.js + inventory.js updated:**
- Dynamic imports now point to local `../ew-chat/chat.js` and `../ew-tool-panel/tool-panel.js`
- `document.createElement('nx-chat/nx-tool-panel')` → `ew-chat/ew-tool-panel`
- `querySelector('nx-tool-panel')` selectors updated to `ew-tool-panel`
- Removed `getNx` from canvas.js imports (no longer needed there)

## 2026-04-28

### nx2 canvas — library vs extension panel split
- **`nx-panel-library.js`**: OOTB block library / templates / icons / placeholders UI (fetch, insert, preview, sprites); shares **`nx-panel-extensions.css`** with the iframe host.
- **`nx-panel-extensions.js`**: **`nx-panel-extension`** only chooses **`nx-panel-library`** vs BYO **`iframe`** + **`iframe-protocol`**.

### nx2 canvas — tool panel sections (Editor / Library / Extensions)
- **`helpers.js`**: **`getCanvasToolPanelViews`** — Editor placeholder tab (`editor-coming-soon`), **Library** = OOTB plugins + **`aem-assets`** (sorted **`blocks` → `aem-assets` → `icons` → `templates` → `placeholders`**), **Extensions** = other configured plugins.
- **`tool-panel.js` / `.css`**: Picker items built with **`nx-picker`** **`section`** headings; initial tab is **`views[0]`**; prune **`_loaded`** / clear content when **`views`** empty or ids change. Placeholder host class **`.nx-tool-panel-editor-placeholder`**.
- **`canvas.js`**: loads **`getCanvasToolPanelViews`** instead of **`getExtensionViews`**.

### nx2 utils — DA config API
- **`nx2/utils/daConfig.js`**: **`getFirstSheet`**, **`fetchDaConfigs`** (moved from **`nx-panel-extensions/config.js`**). Canvas **`helpers.js`** / **`aem-assets.js`** import from utils; branch **`ref`** stays local to **`helpers.js`**.

### nx2 canvas — library panel action icons (da.live parity)
- **`nx-panel-extensions.js` / `.css`**: Add / Preview use the same **`/blocks/edit/img/`** SVGs and **`<use href="#S2_Icon_Experience_Add">` / `#S2_Icon_ExperiencePreview`** pattern as da.live **`da-library`** (via shared **`inlinesvg`** preload). Source SVGs live in **`.ext-svg-sprites`** (visually hidden) so they are not laid out in the panel body.

### nx2 canvas — block variants: no inline DOM preview
- **`nx-panel-extensions.js` / `.css`**: variant rows no longer embed **`v.dom`** in the Lit tree (avoids cloning / ownership issues). Insert still uses **`variant.dom`** via **`_insertBlock`**.

### nx2 canvas — AEM Assets Cancel closes panel
- **`aem-assets.js`**: pass **`onClose`** through to **`PureJSSelectors.renderAssetSelector`** (same hook as da.live **`da-assets.js`**).
- **`nx-panel-extensions.js`**: **`onClose`** dispatches **`nx-panel-close`** so **`panel.js`** hides the right aside.

### nx2 canvas — `experience` for picker / tab bypass (`window`, `fullsize-dialog`)
- **`helpers.js`**: **`extensionToPanelView`** passes through **`experience`** and **`sources`** from the extension config (no separate URL / modal flags).
- **`aem-assets.js`**: **`getAssetsPlugin`** uses **`experience: 'fullsize-dialog'`** (was **`aem-assets`**).
- **`picker.js` / `.css`**: **`experience === 'window'`** + **`sources[0]`** → new tab; **`fullsize-dialog`** → **`nx-picker-experience-dialog`** (no **`change`**); open-in icon for those rows.
- **`tool-panel.js` / `.css`**: same rules in **`_activate`** / **`showView`**; **`_fullsizeDialogViewId`** drives **`.tool-panel-fullsize-dialog`**; body mounts **`await view.load()`**. **`@nx-panel-close`** on **`dialog`** stops propagation and closes the dialog (not the whole panel).
- **`nx-panel-extensions.js`**: **`fullsize-dialog` + `aem-assets`** renders the assets host div and runs **`renderAssets`** from **`updated`**; other **`fullsize-dialog`** third-party configs use the iframe path as today.
- **`nx-panel-extensions.js`**: no inline AEM Assets mount (modal-only).

## 2026-04-27

### nx2 chat — collab after approval
- **`chat-controller.js`**: **`_pageContextForAgent()`** shared by **`sendMessage`** and **`approveToolCall`** so post-approval **`/chat`** resumes include **`pageContext`** (da-agent collab gate).

### nx-breadcrumb — drop large variant
- **`breadcrumb.js` / `breadcrumb.css`**: removed **`variant`** (was only **`large`**); typography and chevrons use the default **M** component tokens everywhere.
- **`nav.js`**: nav breadcrumb no longer sets **`variant="large"`**.

## 2026-04-24

### nx2 canvas — slash “Open library” → Blocks tab
- **`command-defs.js`**: `nx-canvas-open-panel` detail includes `viewId: 'blocks'` so the after tool panel selects the Blocks extension when present.
- **`canvas.js`**: `openCanvasPanel` accepts optional `preferredViewId` from event `viewId`; after `syncToolPanelViews`, waits for `updateComplete` then calls **`nx-tool-panel` `showView`** only if `views` contains that id.
- **`tool-panel.js`**: public **`showView(id)`** wraps `_activate` for external callers.

### nx2 nav / browse — hash breadcrumbs (minimal)
- **`nx2/blocks/shared/breadcrumb/`**: **`nx-breadcrumb`** — optional **`.baseUrl`**, **`.pathSegments`**; parent steps are plain **`<a href>`** (hash-only or resolved via **`resolveBreadcrumbHref`** + current **`location.search`**). **`hashStateToPathSegments`** / **`pathSegmentsToCrumbs`** in **`utils.js`**. No custom events.
- **`nav.js` / `nav.css`**: **`decorateBreadcrumbs(fragment)`** — same idea as **`decorateBrand`**: mutates the loaded fragment, returns **`null`** or **`{ baseUrl }`**; **`loadNav`** sets **`_navBreadcrumbs`** (@state) and plain **`_breadcrumbBaseHref`**. **`HashController`**, **`brand-cluster`**, **`brand-area`** on the brand **`<a>`**.
- **`browse.js`**: unchanged integration — **`nx-breadcrumb`** with segments only (default / medium typography).

### nx2 canvas — split editor view
- **`nx-canvas-header`**: third segmented control option `split` (grid-compare icon, `aria-label` / `title` “Split view”); `EDITOR_VIEWS` includes `split`.
- **`canvas.js` / `canvas.css`**: `normalizeCanvasEditorView` persists `split`. Split layout, gutter DOM, drag/persist ratio, and split-only CSS live in **`nx-editor-split/`** (`nx-editor-split.js` + `nx-editor-split.css`, adopted on import): **`nx-canvas-editor-mount--split`** row (**WYSIWYG left**, 2px **`nx-canvas-split-gutter`**, **doc right**), **`--nx-canvas-split-ratio`**, pointer-drag 15–85% → sessionStorage (`nx-canvas-split-ratio`). Split-mode **`nx-editor-wysiwyg`** uses matching **`flex-basis` / `width` / `min-width`** so the preview column does not collapse before the iframe is ready.
- **`nx-editor-doc` / `nx-editor-wysiwyg`**: visibility treats `split` like both single-pane modes (doc + preview visible when iframe port is ready). **`nx-editor-wysiwyg`**: host `hidden` only when the canvas mode hides the preview entirely; while cookies / quick-edit port load, **`.nx-editor-wysiwyg-surface`** is `hidden` so the custom element still participates in split flex sizing without a layout jump.
- **`selection-toolbar.js`**: ProseMirror selection toolbar sync runs in `split` as well as `content`.
- **`selection-toolbar.js` / `handlers.js`**: iframe `selection-change` marks PM transactions with meta and plugin state (`fromIframe`); doc-based `syncToolbar` / doc scroll positioning skip while the mirrored range came from WYSIWYG so split view does not draw the bar from doc `coordsAtPos`. Collapsed iframe selection dispatches a no-op tr to clear that origin.

## 2026-04-23

### Canvas actions — no constructor
- `canvas-actions.js`: `HashController` and initial `_busy` moved to class fields so the custom constructor can be dropped; `_sendIcon` is not a reactive property (set once in `firstUpdated` + `requestUpdate()`); dropped redundant `requestUpdate()` after `_busy` / `_error` changes (Lit `@state` assignments schedule updates).

### Canvas prose — undo/redo keymap
- `prose.js`: removed custom `handleUndo` / `handleRedo` that duplicated `yUndo` / `yRedo` from y-prosemirror (same pattern as `nx-editor-wysiwyg/utils/handlers.js` and da.live’s underlying commands).

## 2026-04-22

### Canvas prose — keymap order aligned with da.live
- `prose.js`: moved `keymap(baseKeymap)` to after `buildKeymap` + `handleTableBackspace` (and `codemark` after `baseKeymap`), matching `da-live/blocks/edit/prose/index.js`, so full-table delete with Backspace and Enter in lists behave like da.live.

### Canvas prose — plugins ported from da.live
- Added `nx2/blocks/canvas/nx-editor-doc/prose-plugins/`: `codemark`, `columnResizing` (from `da-y-wrapper`), `imageDrop`, `imageFocalPoint`, `tableSelectHandle`, `sectionPasteHandler`, `base64Uploader`, plus `sourceUploadContext`, `tableUtils`, `inlinesvg`, `focalPointDialog` (native `<dialog>`; no face-api).
- Wired plugins in `prose.js` for writable sessions; styles in `nx-editor-doc.css`. Upload paths derive from the editor `source` URL. Focal-point block metadata still loads from `https://da.live/.../da-library/helpers/`.

## 2026-04-21

### Canvas editor — selection toolbar + slash shared helpers
- **`selection-toolbar.js`**: exports `EDITOR_TEXT_FORMAT_ITEMS` and prose helpers (`applyHeadingLevel`, `wrapInBlockquote`, `setCodeBlock`, `setParagraph`, list wraps) for slash menu; block-type picker from `BLOCK_TYPE_PICKER_DEFS`; `STRUCTURE_COMMANDS` (`isActive` + `run`); `markIsActiveInSelection`; structure buttons from a toolbar subset of `EDITOR_TEXT_FORMAT_ITEMS`.
- **`slash-menu-items.js` / `slash-menu-handlers.js`**: import shared catalog/helpers from `selection-toolbar.js` (slash-only rows stay in items).

## 2026-03-21

### AGENTS.md creation

Created AGENTS.md to capture conventions not derivable from the code. Key entries:

- `undefined` vs empty array for loading state detection
- `somethingUrl` (URL object) vs `href` (string) naming convention
- Avoid attaching custom properties to `window` (built-in browser APIs are fine)
- Error return shape (`{ error }` vs `{ json }`)
- Lazy loading with `firstUpdated` + null check pattern
- IIFE memoization pattern
- Functional style with companion utils

### Nav/sidenav semantic markup

Decided to wrap nav and sidenav in semantic HTML elements:

- `<header>` wraps `<nx-nav>`
- `<nav>` wraps `<nx-sidenav>` — gives `navigation` landmark for free
- header and nav are siblings in the DOM
- Skipping `aria-label` on `<nav>` unless multiple nav landmarks are needed

## 2026-03-22

### AGENTS.md expanded

- Added Adobe Spectrum design language section — Nexter uses Spectrum _design_ but not Spectrum libraries. Reference sites: express.adobe.com, experience.adobe.com.
- Added light/dark mode as a hard requirement with `light-dark()` CSS tip.
- Expanded lazy loading strategies: DOM-first hydrate-later, event-driven loading.
- Added iframe/customer code isolation convention (`setInterval` polling over `setTimeout`).
- Renamed "sidecar" utils to "companion" utils.

### CLAUDE.md & WORKLOG.md workflow

- Added `CLAUDE.md` instruction to read AGENTS.md for conventions.
- Added worklog trimming rule: delete git-recoverable info, condense completed work, keep open questions and key decisions.

### README.md updated

- Added "Context" section linking to AGENTS.md and WORKLOG.md with descriptions.

## 2026-04-02

### nx2 `blocks/panel/` (app-frame side panels)

- Added `panel.js`: Lit `nx-panel` (shadow shell, default slot, resize handle in shadow), `createPanel` / `showPanel` (`{ width, beforeMain }`), `setPanelsGrid` for app-frame column/area CSS vars. Shell is `aside.panel` with `data-position` before/after main; `createPanel` / `showPanel` return the `nx-panel` element. Empty `aside` after removing `nx-panel` is dropped in `disconnectedCallback`.
- `decorate(block)`: if the block has an anchor → `loadFragment(a.href)` → `createPanel`, move fragment children onto `nx-panel` with DOM APIs, remove the block.
- Styling split: `styles.css` keeps app-frame grid (`--app-frame-*`, `body.app-frame` row); `panel.css` holds panel surface and resize affordance.
- Mobile-first: default `body.app-frame` uses fixed panel insets + `:has(aside.panel)::before` scrim; `@media (width >= 600px)` restores grid layout and clears modal positioning. `setPanelsGrid` always sets `--app-frame-*` (only applied at 600px+).

## 2026-04-03

### utils.js rewrite — multi-environment DA service config

- Replaced stub `DA_ORIGIN`/`daFetch` exports with real environment-aware origins for DA services (admin, collab, content, preview, etc.).
- `getEnv(key, envs)` resolves origin per service: checks query param → localStorage → default (stage for dev/stage, prod for prod).
- Removed `HashController` reactive controller; sidenav no longer uses it.
- `parseWindowPath` now returns `null` for missing/invalid hashes and strips trailing `/index` from hash.

### New api.js — extracted API layer

- `daFetch` handles auth token injection, checks URL against `ALLOWED_TOKEN` origins before attaching bearer.
- `ping`, `source`, `list`, `signout` — thin wrappers for DA/AEM endpoints.
- Profile block now imports `signout` from api.js instead of inlining the fetch.

### CSS: class selectors → meta-content selectors

- Spectrum Edge and app-frame layouts no longer rely on JS adding classes (`spectrum-edge`, `app-frame`).
- Replaced with `html:has(meta[content="edge-delivery"])` and `html:has(meta[content="app-frame"])` — pure CSS, no JS decoration needed.
- Removed `spectrum-edge` class addition from `decorateDoc` in nx.js.
- App-frame grid extracted to its own top-level rule block.

### profile.js — handleScheme simplification

- Color scheme toggle simplified: remove both classes, add the toggled one. No intermediate object.

### AGENTS.md — "parse, don't validate" convention

- Added to JS conventions section. Core idea: push validation to the boundary where data enters, return `null` or a well-formed result — no ambiguous middle ground. Downstream code trusts the shape without re-checking.
- Codifies the distinct meaning of `null` (absent), `undefined` (not yet loaded), and `''` (explicitly cleared).
- `parseWindowPath` is the canonical example: returns a clean `{ view, org, site, path }` or `null`.

## 2026-05-07

### nx2/utils/api.js — namespaced helpers + Helix 6 endpoint coverage
- Replaced flat exports (`getSource`, `putSource`, etc.) with namespaced objects: `source`, `versions`, `config`, `org`, `status`, `aem` (combined preview + live), `log`, `snapshot`, `jobs`. Low-level primitives (`daFetch`, `isHlx6`, `signout`, `hlx6ToDaList`) stay top-level.
- Two private URL builders: `getDaApiPath` for DA ↔ AEM endpoints (source/list/config/versions), `getAemApiPath` for AEM-only endpoints. AEM-only legacy fallback hits `HLX_ADMIN` with hardcoded `ref=main`.
- Bulk endpoints inlined: `status.get`, `aem.preview`/`unPreview`/`publish`/`unPublish`, `snapshot.addPath`/`removePath` accept `daPath` as string or array. Array of length ≥ 2 dispatches to `/*` with JSON body `{ paths, delete? }`.
- hlx6-only methods (`source.copy`/`move`, `versions.get`, `org.listSites`, `config.getAggregated`, `jobs.test`) return `{ error, status: 501 }` on legacy.
- IMS import refactored from doubly-dynamic IIFE to relative `import { loadIms, handleSignIn } from './ims.js';` — same production behavior, no top-level await, lets the wtr importmap mock cleanly.
- Snapshots: new API uses plural `/snapshots/{path}`, legacy uses singular `/snapshot/{org}/{site}/main{path}` — handled in `getAemApiPath`. Same singular/plural switch for `jobs`/`job`.
- Migrated `nx/blocks/importer/index.js` from `putSource` to `source.put`.
- New tests at `test/nx2/utils/api.test.js` (68 tests) covering daFetch, isHlx6, every namespace method, bulk dispatcher, hlx6-only short-circuits, hlx6ToDaList, signout. Added `/nx2/utils/ims.js` → `/nx2/test/mocks/ims.js` to the top-level `web-test-runner.config.mjs` importmap.

### Out of scope
- `code`, `cache`, `index`, `sitemap`, `media`, `discover` namespaces — explicitly skipped.
- Login/logout/profile, config sub-namespaces (users/secrets/apikeys/tokens), nested config, profile config, org profiles — DA uses IMS, none of these are needed in the DA flow.
- `versions.get` legacy — DA's versionsource get-by-id pattern isn't documented and existing repo usage only has POST-to-create. Marked hlx6-only with 501 on legacy.

## 2026-04-08

### nx2 canvas — split toggle moved into panel chrome

- Canvas chat/tool panels get the same split-left / split-right control as `nx-canvas-header`, placed top-right inside `.panel-body`; the header copy is hidden while that side's panel is visible. `restorePanels` still fires `nx-panels-restored` so restored panels get the bar.

### nx2 canvas — panel toggling owned by `canvas.js`

- `toggleCanvasPanel` and fragment URLs live in `blocks/canvas/canvas.js`; `nx-canvas-header` dispatches `nx-canvas-toggle-panel` (`detail.position`: `before` | `after`, aligned with `aside.panel[data-position]`) and the decorate step listens on the host.

### nx2 canvas block — load `canvas.css`

- `canvas.js` now calls `loadStyle(import.meta.url)` and adopts the sheet on `document` once (deduped), matching nx's automatic block CSS for light-DOM rules (e.g. `.fragment-content`).

### nx2 doc editor (canvas migration, no toolbar / no quick-edit)
- **`nx2/utils/daFetch.js`**: `DA_ORIGIN`, `COLLAB_ORIGIN`, `CON_ORIGIN`, `AEM_ORIGIN` with `?da-admin=` / localStorage overrides (aligned with da-live); `daFetch` attaches bearer for allowlisted admin/content/AEM URLs. **`utils.js`** re-exports `DA_ORIGIN` and `daFetch`; **profile** imports from `daFetch.js`.
- **Deps**: `da-y-wrapper` + `da-parser` dist copied from da-live into `nx2/deps/…`; **`head.html`** importmap; **`npm run nx2:copy:editor-deps`** (`nx2/scripts/copy-editor-deps.mjs`, optional `DA_LIVE_ROOT`).
- **Superseded 2026-04-09** — see **nx-editor-doc** / **nx-editor-wysiwyg** below (renamed from `nx-doc-editor` / `nx-wysiwyg-frame`; `prose.js` + `extraPlugins`; quick-edit + preview utils under wysiwyg).

### nx2 canvas — quick-edit (controller=parent) WYSIWYG
- **Superseded 2026-04-09** — structure was `nx-doc-editor` + `nx-wysiwyg-frame`; see next section.

## 2026-04-17

### nx2 canvas — selection toolbar block types + inline code
- **`selection-toolbar.js`**: “Change into” picker includes **Code block** (`setBlockType(code_block)`); new **Inline code** toggle uses the schema `code` mark (`toggleMarkOnSelection`). Toolbar order: block-type picker, then mark buttons, then structure actions (separators between groups).
- **`canvas.css`**: monospace styling for the inline-code toolbar button.

## 2026-04-14

### nx2 canvas — PR #351 review follow-up
- **`canvas.js`**: `nx-canvas-editor-active` on the mount root replaces direct `hidden` toggling on `nx-editor-doc` / `nx-editor-wysiwyg`; each editor listens on `parentElement` and updates its own visibility (wysiwyg still gates on `data-nx-wysiwyg-port-ready`).
- **`nx-editor-wysiwyg`**: close unused parent-side `MessageChannel` ports before each init retry and on disconnect; keep the port handed to `nx-editor-doc` open.
- **`nx-editor-doc`**: `port.close()` when clearing the quick-edit controller port.

### nx2 canvas — document paths without `.html`
- Hash / `ctx.path` is `org/site/...` with no `.html` suffix; **`buildSourceUrl`** no longer appends `.html`**. Quick-edit pathname / iframe URL / controller pathname use the path segments as-is (removed `.replace(/\.html$/i)`); **`image.js`** `getPageName` no longer strips `.html`.

## 2026-04-09

### nx2 canvas — editor layout rename + file split
- **`nx2/blocks/canvas/nx-editor-doc/`**: `nx-editor-doc` Lit element + CSS; **`prose.js`** — Yjs + ProseMirror init only, `extraPlugins` for injected plugins; **`utils/source.js`** (source URL, HEAD permissions); **`utils/collab.js`** (awareness color + identity).
- **`nx2/blocks/canvas/nx-editor-wysiwyg/`**: `nx-editor-wysiwyg` Lit iframe + cookie + MessageChannel; **`quick-edit-controller.js`** (MessagePort → ProseMirror).
- **`nx2/blocks/canvas/editor-utils/`** (2026-04-14): shared editor plumbing — **`preview.js`**, **`document.js`**, **`state.js`**; **`prose-diff.js`** (`createTrackingPlugin`, doc diff helpers for ProseMirror → iframe sync; wired from `nx-editor-doc.js` into `initProse`).
- **`canvas.js` / `canvas.css`**: lazy-import `nx-editor-doc` + `nx-editor-wysiwyg`; `nx-editor-doc` listens on `parentElement` for `nx-wysiwyg-port-ready` and sets `quickEditPort`.

## 2026-04-04

### Panel-aware default-content max-width

- When either side panel is visible (`aside.panel:not([hidden])`), `.default-content` inside `main` now uses `max-width: 83.4%` instead of the fixed `--se-grid-container-width` value.
- Uses sibling selectors: `main:has(~ aside.panel:not([hidden]))` for panels after main, `aside.panel:not([hidden]) ~ main` for panels before main.
- The fixed `1200px` media query (`@media (width >= 1440px)`) remains for the no-panel case.

## 2026-05-13

### `replaceHtml` da-metadata serialization
- `replaceHtml` was interpolating `${value}` directly into the `<div class="da-metadata">` rows. `getElementMetadata` returns values as `{ content, text }` objects, so any caller that round-tripped existing metadata (`rolloutCopy`, `mergeCopy`) wrote `[object Object]` into the saved HTML.
- Fix unwraps `value.text` when present, falls back to the raw value, and emits `''` for nullish — so the function handles both shapes (object from `getElementMetadata`, plain string from `daMetadata['diff-label-local'] = labelLocal`).
- Kept `getElementMetadata`'s `{ content, text }` shape since `regional-diff` callers use `.content` (the DOM element) directly for diffing.

## 2026-04-14

### nx2 chat — tool approval UI

- Approval popover: persistent `nx-popover` (added `persistent` flag to skip light-dismiss) positioned above the chat form via `getBoundingClientRect()` on the host element. Auto-shows/closes in `updated()` when `toolCards` changes.
- Approval card (`renderApprovalCard` in `renderers.js`): tool name, summary line, three action buttons (Reject/Always approve/Approve) with `<kbd>` shortcut hints.
- Approval summary priority: `humanReadableSummary` → `sourcePath→destinationPath` → `path` → `skillId` → `name`. `content` excluded. Field names extracted to `TOOL_INPUT` in `constants.js` (same TODO as `AGENT_EVENT`).
- Auto-approve: if tool is in `_autoApprovedTools`, card goes straight to `approved` state — skips `approval-requested` entirely to avoid flash.
- "Always approve" is conversation-scoped — resets on `clear()` only, not per message.
- Conversation history keyed by `org--site--userId` — site-scoped, not path-scoped.
- Agent stream contract and persistence model documented in `docs/chat-ui-component.md`.
