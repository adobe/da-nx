/* eslint-disable import/no-extraneous-dependencies */

import { importMapsPlugin } from '@web/dev-server-import-maps';
import { chromeLauncher, defaultReporter, summaryReporter } from '@web/test-runner';
// eslint-disable-next-line import/extensions
import diffReporter from './tools/wtr/diffReporter.mjs';

const GITHUB_ACTIONS = process.env.GITHUB_ACTIONS === 'true';

function customReporter() {
  return {
    async reportTestFileResults({ logger, sessionsForTestFile }) {
      sessionsForTestFile.forEach((session) => {
        session.errors?.forEach((error) => {
          logger.log(`${session.testFile}:`, error.stack || error.message);
        });
        session.testResults?.tests.forEach((test) => {
          if (!test.passed && !test.skipped) {
            logger.log(test);
          }
        });
      });
    },
  };
}

export default {
  coverageConfig: {
    include: [
      '**/nx/**',
      '**/nx2/**',
      '**/scripts/**',
    ],
    exclude: [
      '**/mocks/**',
      '**/node_modules/**',
      '**/test/**',
      '**/deps/**',
    ],
  },
  testFramework: { config: { retries: GITHUB_ACTIONS ? 1 : 0 } },
  plugins: [importMapsPlugin({})],
  // Test files run concurrently. As tabs of one window, all but the active one are hidden
  // and Chrome pauses their requestAnimationFrame, so give each page its own window.
  browsers: [chromeLauncher({ createPage: ({ context }) => context.newPage({ type: 'window' }) })],
  reporters: [
    defaultReporter({ reportTestResults: false, reportTestProgress: true }),
    customReporter(),
    summaryReporter(),
    diffReporter(),
  ],
  testRunnerHtml: (testFramework) => `
    <html>
      <head>
        <script type="importmap">
          {
            "imports": {
              "da-lit": "/deps/lit/dist/index.js",
              "da-y-wrapper": "https://da.live/deps/da-y-wrapper/dist/index.js",
              "https://da.live/blocks/shared/prose-cleanup.js": "/test/mocks/prose-cleanup.js",
              "https://da.live/nx/utils/sdk.js": "/test/mocks/da-sdk.js",
              "/nx/public/sl/components.js": "/test/mocks/sl-components.js",
              "/nx2/utils/ims.js": "/test/nx2/mocks/ims.js",
              "/scripts/utils.js": "/test/nx2/mocks/scripts-utils.js"
            }
          }
        </script>
        <link rel="icon" href="/libs/img/favicons/favicon.ico" size="any">
        <script type='module'>
          const oldFetch = window.fetch;
          window.fetch = async (resource, options) => {
            if (!resource.startsWith('/') && !resource.startsWith('http://localhost')) {
              console.error(
                '** fetch request for an external resource is disallowed in unit tests, please find a way to mock! https://github.com/orgs/adobecom/discussions/127 provides guidance on how to fix the issue.',
                resource
              );
            }
            return oldFetch.call(window, resource, options);
          };

          const oldXHROpen = XMLHttpRequest.prototype.open;
          XMLHttpRequest.prototype.open = async function (...args) {
            let [method, url, asyn] = args;
            if (!resource.startsWith('/') && url.startsWith('http://localhost')) {
              console.error(
                '** XMLHttpRequest request for an external resource is disallowed in unit tests, please find a way to mock! https://github.com/orgs/adobecom/discussions/127 provides guidance on how to fix the issue.',
                url
              );
            }
            return oldXHROpen.apply(this, args);
          };

          const observer = new MutationObserver((mutationsList, observer) => {
            for(let mutation of mutationsList) {
              if (mutation.type === 'childList') {
                for(let node of mutation.addedNodes) {
                  if(node.nodeName === 'SCRIPT' && node.src && !node.src.startsWith('http://localhost')) {
                    console.error(
                      '** An external 3rd script has been added. This is disallowed in unit tests, please find a way to mock! https://github.com/orgs/adobecom/discussions/814#discussioncomment-6060891 provides guidance on how to fix the issue.',
                      node.src
                    );
                  }
                }
              }
            }
          });
          observer.observe(document.head, { childList: true });
        </script>
      </head>
      <body>
        <script type='module' src='${testFramework}'></script>
      </body>
    </html>`,
  // Comment in the files for selectively running test suites
  // npm run test:file:watch allows to you to run single test file & view the result in a browser.
  // files: ['**/utils.test.js'],
};
