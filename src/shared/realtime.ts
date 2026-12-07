import type { Server as SocketServer } from 'socket.io';

let socketServer: SocketServer | null = null;

export function attachRealtimeServer(server: SocketServer): void {
  socketServer = server;
}

export function emitFamilyUpdate(familyId: string): void {
  socketServer?.to(`family:${familyId}`).emit('family.updated', {
    updatedAt: new Date().toISOString(),
  });
}

export function revokeUserSockets(userId: string): void {
  socketServer?.in(`user:${userId}`).disconnectSockets(true);
}

export function revokeSessionSockets(sessionId: string): void {
  socketServer?.in(`session:${sessionId}`).disconnectSockets(true);
}
