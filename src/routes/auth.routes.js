import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import {
  registerValidator,
  loginValidator,
  updatePasswordValidator,
  forgotPasswordValidator,
  resetPasswordValidator,
} from '../validators/auth.validator.js';
import { validateFields } from '../middlewares/validate.middleware.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';

import { limitRequests } from '../middlewares/rateLimit.middleware.js';
const router = Router();
const loginLimit = limitRequests(30, 15*60*1000);
const recoveryLimit = limitRequests(12, 15*60*1000);

// Rutas públicas
router.post('/register', registerValidator, validateFields, authController.register);
router.post('/login', loginLimit, loginValidator, validateFields, authController.login);
router.post('/forgot-password', recoveryLimit, forgotPasswordValidator, validateFields, authController.forgotPassword);
router.post('/reset-password', recoveryLimit, resetPasswordValidator, validateFields, authController.resetPassword);

// Rutas protegidas
router.get('/me', authenticateToken, authController.getMe);
router.put('/update-password', authenticateToken, updatePasswordValidator, validateFields, authController.updatePassword);

export default router;
