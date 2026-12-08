/**
 * A throwaway self-signed certificate for TLS specs on loopback: CN and SAN `models.internal` and
 * `127.0.0.1`, valid until 2126. Generated once with openssl for these specs; the key protects
 * nothing and is not a secret. Not part of the package build.
 */
export const TLS_FIXTURE = Object.freeze({
  key: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgHBYqDPdu9bJAg1SC
QYOEbmxuy795Ujg2Ye+C0MMZ5IGhRANCAASFtY8yAmgtTtf4s8BcQgLhCH0ZbSV2
f66u2Efb1902BL5srgidhOAb8uyiM1PMiqt57qU1ZDlwUWt1ULwRge0W
-----END PRIVATE KEY-----
`,
  cert: `-----BEGIN CERTIFICATE-----
MIIBrTCCAVOgAwIBAgIUb/3liYXlV7bN1Lbws/ByAtAsh5AwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPbW9kZWxzLmludGVybmFsMCAXDTI2MTIwODAzNTM0NFoYDzIx
MjYxMTE0MDM1MzQ0WjAaMRgwFgYDVQQDDA9tb2RlbHMuaW50ZXJuYWwwWTATBgcq
hkjOPQIBBggqhkjOPQMBBwNCAASFtY8yAmgtTtf4s8BcQgLhCH0ZbSV2f66u2Efb
1902BL5srgidhOAb8uyiM1PMiqt57qU1ZDlwUWt1ULwRge0Wo3UwczAdBgNVHQ4E
FgQUe4XaqyT1MxHtdrxbKt6SoS+IE4cwHwYDVR0jBBgwFoAUe4XaqyT1MxHtdrxb
Kt6SoS+IE4cwDwYDVR0TAQH/BAUwAwEB/zAgBgNVHREEGTAXgg9tb2RlbHMuaW50
ZXJuYWyHBH8AAAEwCgYIKoZIzj0EAwIDSAAwRQIhANgvh7jqBPZD2V37u2JZPk63
ewcdrXj9ma0chp2w8Q5AAiA0/Jzw++e6GUE3A4zk+JCFnp/9HlU+8YeP2qpKggcf
Ig==
-----END CERTIFICATE-----
`,
});
