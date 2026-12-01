import { isFutureSession } from '../utils/calendar.js';
import { asistenciasRepository } from '../repositories/asistencias.repository.js';
import { pool } from '../config/db.js';

export class AsistenciasService {
  constructor(repository = asistenciasRepository) {
    this.repository = repository;
  }

  async marcarAsistencia({ id_reserva, asistio }, user) {
    if (!Number.isSafeInteger(Number(id_reserva)) || Number(id_reserva) <= 0 || typeof asistio !== 'string' || !['si', 'no'].includes(asistio.toLowerCase())) {
      const error = new Error("Debes enviar 'id_reserva' y 'asistio' ('si' o 'no')");
      error.statusCode = 400;
      throw error;
    }

    const valorAsistio = asistio.toLowerCase();

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [reserva] = await conn.query(
        `SELECT r.id_reserva, r.estado, h.fecha, h.hora_inicio, h.estado AS horario_estado, h.activo AS horario_activo, e.id_usuario AS coach_id FROM reservas r JOIN horarios h ON h.id_horario=r.id_horario JOIN entrenadores e ON e.id_entrenador=h.id_entrenador WHERE r.id_reserva=? AND r.activo=1 FOR UPDATE`,
        [id_reserva]
      );
      if (!reserva.length) throw Object.assign(new Error('Reserva no encontrada'), {statusCode:404});
      if (!user || (user.rol !== 'administrador' && Number(reserva[0].coach_id) !== Number(user.id_usuario))) throw Object.assign(new Error('No puedes marcar asistencia de otra clase'), {statusCode:403});
      if (reserva[0].estado === 'cancelada') throw Object.assign(new Error('Reserva cancelada'), {statusCode:409});
      if (reserva[0].horario_estado === 'cancelado' || (Buffer.isBuffer(reserva[0].horario_activo) ? reserva[0].horario_activo[0] !== 1 : !reserva[0].horario_activo)) throw Object.assign(new Error('La sesión no está activa'), {statusCode:409});
      if (isFutureSession(reserva[0].fecha, reserva[0].hora_inicio)) throw Object.assign(new Error('La sesión aún no ha comenzado'), {statusCode:400});
      await this.repository.saveMarcado(id_reserva, valorAsistio, conn);
      await conn.commit();
    } catch (e) { await conn.rollback(); throw e; }
    finally { conn.release(); }

    return {
      id_reserva,
      asistio: valorAsistio,
    };
  }

  async getMisAsistencias(userId) {
    const asistencias = await this.repository.findByUserId(userId);
    return {
      total: asistencias.length,
      asistencias,
    };
  }
}

export const asistenciasService = new AsistenciasService();
