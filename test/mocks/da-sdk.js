// Mock for the DA SDK, which waits for the editor to send the plugin its context and token.
let provide;
const DA_SDK = new Promise((resolve) => { provide = resolve; });

export const provideSdk = (sdk) => provide(sdk);
export default DA_SDK;
