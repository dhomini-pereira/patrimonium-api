const LOCAL_DEVELOPMENT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

export function getCorsOrigins(configuredOrigins: string, nodeEnv: string): true | string[] {
  if (configuredOrigins.trim() === '*') return true;

  const origins = configuredOrigins.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (nodeEnv === 'development') origins.push(...LOCAL_DEVELOPMENT_ORIGINS);
  return [...new Set(origins)];
}
