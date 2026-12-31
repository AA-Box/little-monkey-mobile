const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * Expo adds the entitlement for push messages as soon as `expo-notifications`
 * is installed. The app shows only notifications of its own, which need none,
 * and with it Apple's profile would have to allow push as well.
 *
 * It has to stay the first plugin in `app.json`: the first one runs last.
 */
module.exports = function withoutPushEntitlement(config) {
  return withEntitlementsPlist(config, (config) => {
    delete config.modResults['aps-environment'];
    return config;
  });
};
