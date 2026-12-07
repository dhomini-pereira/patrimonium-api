import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { env } from '../config/env';

export interface AccessClaims {
  sub: string;
  familyId: string;
  sessionId: string;
}

export function createAccessToken(claims: AccessClaims): string {
  return jwt.sign(claims, env.JWT_SECRET, { expiresIn: '15m', issuer: 'patrimonium' });
}

export function verifyAccessToken(token: string): AccessClaims {
  return jwt.verify(token, env.JWT_SECRET, { issuer: 'patrimonium' }) as AccessClaims;
}

export function createRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(`${env.JWT_REFRESH_SECRET}:${token}`).digest('hex');
}
