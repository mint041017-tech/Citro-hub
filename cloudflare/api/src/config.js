// Environment-driven configuration (replaces config.rs + config.local.json).

export function getConfig(env) {
  const e = env || {};
  const str = (key, fallback = '') => {
    const value = e[key];
    return value === undefined || value === null || value === '' ? fallback : String(value);
  };
  const glmApiKey = str('GLM_API_KEY');
  const apnsPrivateKey = str('APNS_PRIVATE_KEY');
  const apnsTeamId = str('APNS_TEAM_ID');
  const apnsKeyId = str('APNS_KEY_ID');
  return {
    host: str('HOST', '127.0.0.1'),
    port: Number(str('PORT', '10003')) || 10003,
    dataDir: str('DATA_DIR', './data'),
    glmApiKey,
    glmModel: str('GLM_MODEL', 'glm-5.3-flash'),
    showapiKey: str('SHOWAPI_KEY'),
    inviteCode: str('INVITE_CODE'),
    apnsTeamId,
    apnsKeyId,
    apnsBundleId: str('APNS_BUNDLE_ID', 'com.chimu.crew'),
    apnsPrivateKey,
    apnsPrivateKeyFile: str('APNS_PRIVATE_KEY_FILE'),
    aiEnabled: glmApiKey !== '',
    apnsEnabled: apnsTeamId !== '' && apnsKeyId !== '' && apnsPrivateKey !== '',
  };
}
