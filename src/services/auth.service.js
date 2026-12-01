import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { usuariosRepository } from '../repositories/usuarios.repository.js';

// Almacén temporal en memoria para códigos de recuperación (15 minutos de vigencia)
const passwordResetCodes = new Map();

export class AuthService {
  constructor(repository = usuariosRepository) {
    this.repository = repository;
  }

  generateToken(user) {
    const secret = process.env.JWT_SECRET;
    const expiresIn = process.env.JWT_EXPIRES_IN || '24h';
    return jwt.sign(
      {
        id_usuario: user.id_usuario,
        correo: user.correo,
        id_rol: user.id_rol,
        rol: user.rol_nombre || user.rol,
      },
      secret,
      { expiresIn }
    );
  }

  async register({ nombre, dni, correo, contrasenia, telefono, contacto_emergencia, telefono_emergencia }) {
    const existingEmail = await this.repository.findByEmail(correo);
    if (existingEmail) {
      const error = new Error('El correo electrónico ya se encuentra registrado');
      error.statusCode = 409;
      throw error;
    }

    if (dni) {
      const existingDni = await this.repository.findByDni(dni);
      if (existingDni) {
        const error = new Error('El número de DNI ya se encuentra registrado');
        error.statusCode = 409;
        throw error;
      }
    }

    const hashedPassword = await bcrypt.hash(contrasenia, 10);
    const idRolCliente = 3;
    const idTipoUsuarioRegular = 2;

    const newUserId = await this.repository.create({
      nombre,
      dni: dni || null,
      correo,
      contrasenia: hashedPassword,
      telefono: telefono || null,
      id_rol: idRolCliente,
      id_tipo_usuario: idTipoUsuarioRegular,
      contacto_emergencia: contacto_emergencia || null,
      telefono_emergencia: telefono_emergencia || null,
    });

    const userPayload = {
      id_usuario: newUserId,
      nombre,
      correo,
      dni: dni || null,
      telefono: telefono || null,
      id_rol: idRolCliente,
      rol_nombre: 'cliente',
      id_tipo_usuario: idTipoUsuarioRegular,
      tipo_usuario_nombre: 'regular',
      foto_url: null,
    };

    const token = this.generateToken(userPayload);

    return {
      usuario: userPayload,
      token,
    };
  }

  async login({ login, contrasenia }) {
    const user = await this.repository.findByLogin(login);
    if (!user) {
      const error = new Error('Credenciales inválidas: Correo o DNI no encontrado');
      error.statusCode = 401;
      throw error;
    }

    const isActivo = Buffer.isBuffer(user.activo) ? user.activo[0] === 1 : Boolean(user.activo);
    if (!isActivo) {
      const error = new Error('Tu cuenta ha sido desactivada. Comunícate con recepción de SmartGym.');
      error.statusCode = 403;
      throw error;
    }

    let passwordMatches = false;
    try {
      passwordMatches = await bcrypt.compare(contrasenia, user.contrasenia);
    } catch {
      passwordMatches = false;
    }

    if (!passwordMatches) {
      const error = new Error('Credenciales inválidas: Contraseña incorrecta');
      error.statusCode = 401;
      throw error;
    }

    const token = this.generateToken({
      id_usuario: user.id_usuario,
      correo: user.correo,
      id_rol: user.id_rol,
      rol_nombre: user.rol_nombre,
    });

    user.rol = user.rol_nombre;
    delete user.contrasenia;

    return {
      usuario: user,
      token,
    };
  }

  async updatePassword(userId, { contrasenia_actual, nueva_contrasenia }) {
    const currentHash = await this.repository.getPasswordById(userId);
    if (!currentHash) {
      const error = new Error('Usuario no encontrado');
      error.statusCode = 404;
      throw error;
    }

    let isValid = false;
    try {
      isValid = await bcrypt.compare(contrasenia_actual, currentHash);
    } catch {
      isValid = false;
    }

    if (!isValid) {
      const error = new Error('La contraseña actual ingresada es incorrecta');
      error.statusCode = 400;
      throw error;
    }

    const newHashed = await bcrypt.hash(nueva_contrasenia, 10);
    await this.repository.updatePassword(userId, newHashed);
  }

  async forgotPassword(correo) {
    if (!process.env.RESEND_API_KEY || !process.env.RESET_EMAIL_FROM) throw Object.assign(new Error('Recuperación por correo aún no configurada. Contacta a administración.'), {statusCode:503});
    const key = correo.trim().toLowerCase();
    for (const [k,v] of passwordResetCodes) if (v.expiresAt <= Date.now()) passwordResetCodes.delete(k);
    const existing = passwordResetCodes.get(key);
    if (existing && Date.now() - existing.createdAt < 60000) return {};
    const user = await this.repository.findByEmail(correo);
    const active = user && (Buffer.isBuffer(user.activo) ? user.activo[0] === 1 : Boolean(user.activo));
    if (!active) return {};
    const code = String(randomInt(100000, 1000000));
    const record = { code, createdAt: Date.now(), expiresAt: Date.now()+15*60*1000, id_usuario:user.id_usuario, attempts:0 };
    passwordResetCodes.set(key, record);
    try {
      const response = await fetch('https://api.resend.com/emails', {method:'POST', headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type':'application/json'}, body:JSON.stringify({from:process.env.RESET_EMAIL_FROM,to:[user.correo],subject:'SmartGym: recuperación de acceso',text:`Tu código es ${code}. Vence en 15 minutos. Si no solicitaste este cambio, ignora este mensaje.`}),signal:AbortSignal.timeout(10000)});
      if (!response.ok) throw new Error('Proveedor de correo no disponible');
    } catch { passwordResetCodes.delete(key); throw Object.assign(new Error('No se pudo enviar el correo. Intenta más tarde.'),{statusCode:503}); }
    return {};
  }

  async resetPassword({ correo, codigo, nueva_contrasenia }) {
    const record = passwordResetCodes.get(correo.toLowerCase());
    if (!record) {
      const error = new Error('No hay solicitud de recuperación pendiente para este correo o el código expiró');
      error.statusCode = 400;
      throw error;
    }

    if (Date.now() > record.expiresAt) {
      passwordResetCodes.delete(correo.toLowerCase());
      const error = new Error('El código de recuperación ha expirado. Solicita uno nuevo.');
      error.statusCode = 400;
      throw error;
    }

    record.attempts += 1;
    if (record.attempts > 5) { passwordResetCodes.delete(correo.toLowerCase()); throw Object.assign(new Error('Solicita otro código'), {statusCode:429}); }
    if (record.code !== codigo.trim()) {
      const error = new Error('El código de recuperación es incorrecto');
      error.statusCode = 400;
      throw error;
    }

    passwordResetCodes.delete(correo.toLowerCase());
    const hashedPassword = await bcrypt.hash(nueva_contrasenia, 10);
    await this.repository.updatePassword(record.id_usuario, hashedPassword);
  }
}

export const authService = new AuthService();
