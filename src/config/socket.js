import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { pool } from './db.js';
import { notificacionesRepository } from '../repositories/notificaciones.repository.js';
import { sendExpoPushNotification } from '../utils/expoPush.js';

let io = null;

export const initSocket = (server) => {
  io = new Server(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      const [rows] = await pool.query('SELECT u.id_usuario, r.nombre AS rol FROM usuarios u JOIN roles r ON r.id_rol=u.id_rol WHERE u.id_usuario=? AND u.activo=1', [decoded.id_usuario]);
      if (!rows.length) return next(new Error('No autorizado'));
      socket.user = rows[0]; socket.data.exp = decoded.exp;
      next();
    } catch { next(new Error('No autorizado')); }
  });
  io.on('connection', socket => {
    socket.join(`user_${socket.user.id_usuario}`);
    socket.join(`rol_${socket.user.rol.toLowerCase()}`);
    const timer = setTimeout(() => socket.disconnect(true), Math.min(2147483647, Math.max(0, socket.data.exp * 1000 - Date.now())));
    socket.on('disconnect', () => clearTimeout(timer));
    // No se aceptan salas o identidades suministradas por el cliente.
  });

  return io;
};

export const getIO = () => {
  return io;
};

/**
 * Envía una notificación en tiempo real al teléfono de un usuario específico,
 * la almacena en BD y envía una notificación Push a Expo si tiene token registrado.
 */
export const emitNotificationToUser = (userId, notification) => {
  const payload = {
    id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    title: notification.title || 'SmartGym 🏋️',
    body: notification.body || '',
    data: notification.data || {},
    timestamp: new Date().toISOString(),
  };

  // 1. Emitir vía Socket.IO
  if (io) {
    io.to(`user_${userId}`).emit('notificacion', payload);
    console.log(`🔔 [Señal enviada a user_${userId}]: "${payload.title}" - ${payload.body}`);
  }

  // 2. Persistencia en Base de Datos & Expo Push asíncrono
  (async () => {
    try {
      // Guardar en tabla notificaciones
      await notificacionesRepository.crear({
        id_usuario: userId,
        titulo: payload.title,
        mensaje: payload.body,
        tipo: notification.data?.tipo || 'general',
        datos_extra: notification.data || {},
      });

      // Obtener push token de Expo y despachar push
      const pushToken = await notificacionesRepository.obtenerPushTokenPorUsuario(userId);
      if (pushToken) {
        await sendExpoPushNotification({
          tokens: [pushToken],
          title: payload.title,
          body: payload.body,
          data: payload.data,
        });
      }
    } catch (err) {
      console.warn(`[emitNotificationToUser Async] Error en persistencia/push:`, err.message);
    }
  })();

  return true;
};

/**
 * Envía una notificación en tiempo real a todos los usuarios de un rol (ej. 'administrador')
 */
export const emitNotificationToRole = (role, notification) => {
  const payload = {
    id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    title: notification.title || 'SmartGym 🏋️',
    body: notification.body || '',
    data: notification.data || {},
    timestamp: new Date().toISOString(),
  };

  if (io) {
    io.to(`rol_${role.toLowerCase()}`).emit('notificacion', payload);
    console.log(`🔔 [Señal enviada a rol_${role}]: "${payload.title}" - ${payload.body}`);
  }

  // Despachar Push a los miembros del rol
  (async () => {
    try {
      const tokens = await notificacionesRepository.obtenerPushTokensPorRol(role);
      if (tokens.length > 0) {
        await sendExpoPushNotification({
          tokens,
          title: payload.title,
          body: payload.body,
          data: payload.data,
        });
      }
    } catch (err) {
      console.warn(`[emitNotificationToRole Async] Error en push:`, err.message);
    }
  })();

  return true;
};

/**
 * Envía una señal de notificación masiva a todos los dispositivos conectados,
 * la almacena en BD y envía push a todos los dispositivos.
 */
export const emitNotificationToAll = (notification) => {
  const payload = {
    id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    title: notification.title || 'SmartGym 🏋️',
    body: notification.body || '',
    data: notification.data || {},
    timestamp: new Date().toISOString(),
  };

  if (io) {
    io.emit('notificacion', payload);
    console.log(`📢 [Señal Broadcast enviada]: "${payload.title}" - ${payload.body}`);
  }

  (async () => {
    try {
      await notificacionesRepository.crear({
        id_usuario: null,
        titulo: payload.title,
        mensaje: payload.body,
        tipo: 'broadcast',
        datos_extra: notification.data || {},
      });

      const tokens = await notificacionesRepository.obtenerTodosPushTokens();
      if (tokens.length > 0) {
        await sendExpoPushNotification({
          tokens,
          title: payload.title,
          body: payload.body,
          data: payload.data,
        });
      }
    } catch (err) {
      console.warn(`[emitNotificationToAll Async] Error en persistencia/push:`, err.message);
    }
  })();

  return true;
};
