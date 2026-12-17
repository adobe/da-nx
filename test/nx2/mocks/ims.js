let _accessToken = { token: 'test-token' };
let _anonymous = false;
let _userId = 'test-user@AdobeID';
let _imsClientId = 'test-client';
let _displayName = 'Test User';
let _email = 'test-user@adobe.com';
let _io = { user: { avatar: 'https://example.com/avatar.png' } };
let _orgs = { data: [] };
let _ownerOrg;
let _tenantId;
let _projectedProductContext;
let _signInCount = 0;
let _rejectError;

export const IMS_ORIGIN = 'https://ims-na1.adobelogin.com';

export function setMockIms({
  token, anonymous, userId, displayName, email, io, orgs,
  ownerOrg, tenantId, projectedProductContext, imsClientId, rejectError,
} = {}) {
  if (token !== undefined) _accessToken = token;
  if (anonymous !== undefined) _anonymous = anonymous;
  if (userId !== undefined) _userId = userId;
  if (imsClientId !== undefined) _imsClientId = imsClientId;
  if (displayName !== undefined) _displayName = displayName;
  if (email !== undefined) _email = email;
  if (io !== undefined) _io = io;
  if (orgs !== undefined) _orgs = orgs;
  if (ownerOrg !== undefined) _ownerOrg = ownerOrg;
  if (tenantId !== undefined) _tenantId = tenantId;
  if (projectedProductContext !== undefined) _projectedProductContext = projectedProductContext;
  if (rejectError !== undefined) _rejectError = rejectError;
}

export function resetMockIms() {
  _accessToken = { token: 'test-token' };
  _anonymous = false;
  _userId = 'test-user@AdobeID';
  _imsClientId = 'test-client';
  _displayName = 'Test User';
  _email = 'test-user@adobe.com';
  _io = { user: { avatar: 'https://example.com/avatar.png' } };
  _orgs = { data: [] };
  _ownerOrg = undefined;
  _tenantId = undefined;
  _projectedProductContext = undefined;
  _signInCount = 0;
  _rejectError = undefined;
}

export const loadIms = async () => {
  if (_rejectError) throw _rejectError;
  if (_anonymous) return { anonymous: true };
  return {
    anonymous: false,
    accessToken: _accessToken,
    userId: _userId,
    imsClientId: _imsClientId,
    displayName: _displayName,
    email: _email,
    ownerOrg: _ownerOrg,
    tenantId: _tenantId,
    projectedProductContext: _projectedProductContext,
    getIo: async () => _io,
    getOrgs: async () => _orgs,
  };
};

export const getMockSignInCount = () => _signInCount;

export function handleSignIn() {
  _signInCount += 1;
}

export function handleSignOut() {}
