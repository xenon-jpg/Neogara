export type EyeControllerState = {
  yaw: number;
  pitch: number;
  pupilScale: number;
  lidOpen: number;
  threat: number;
  glitch: number;
};

export interface EyeTrackingLayout {
  eyeScale?: number;
  eyeCenterX?: number;
  eyeCenterY?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Browser port of the supplied EyeController, including its spring and blink timing. */
export class EyeController {
  yaw = 0;
  pitch = 0;
  pupilScale = 1;
  lidOpen = 0.86;
  threat = 0;
  glitch = 0;

  private velYaw = 0;
  private velPitch = 0;
  private prevMouse: [number, number] | null = null;
  private stareCooldown = 1.6;
  private blinkPhase = 0;
  private isBlinking = false;
  private nextBlink: number;
  private doubleBlink = false;

  constructor(
    private readonly now: () => number = () => performance.now() / 1000,
    private readonly random: () => number = Math.random,
  ) {
    this.nextBlink = this.now() + 3.2;
  }

  triggerBlink(): void {
    if (!this.isBlinking) {
      this.isBlinking = true;
      this.blinkPhase = 0;
    }
  }

  triggerOverdrive(strength = 0.65): void {
    this.glitch = Math.min(0.85, Math.max(this.glitch, strength));
  }

  update(
    dt: number,
    t: number,
    relMouse: [number, number],
    winSize: [number, number],
    aspect: number,
    nowSeconds = this.now(),
    automatic = true,
    layout: EyeTrackingLayout = {},
  ): EyeControllerState {
    dt = clamp(dt, 1e-4, 0.08);
    const winW = Math.max(1, winSize[0]);
    const winH = Math.max(1, winSize[1]);
    const pointerX = ((relMouse[0] / winW) * 2 - 1) * aspect;
    const pointerY = (relMouse[1] / winH) * 2 - 1;
    const eyeScale = Math.max(0.1, layout.eyeScale ?? 1);
    const mx = (pointerX - (layout.eyeCenterX ?? 0)) / eyeScale;
    const my = (pointerY - (layout.eyeCenterY ?? 0)) / eyeScale;

    let speed = 0;
    if (this.prevMouse !== null) {
      speed = Math.hypot(mx - this.prevMouse[0], my - this.prevMouse[1]) / Math.max(dt, 1e-3);
    }
    this.prevMouse = [mx, my];

    const saccY = automatic ? 0.006 * Math.sin(t * 6.9) + 0.003 * Math.cos(t * 16.7) : 0;
    const saccP = automatic ? 0.005 * Math.cos(t * 5.8) + 0.003 * Math.sin(t * 14.3) : 0;
    const targetYaw = clamp(mx * 0.44, -0.56, 0.56) + saccY;
    const targetPitch = clamp(my * 0.46, -0.40, 0.40) + saccP;

    const stiffness = 145;
    const damping = 20;
    this.velYaw += (stiffness * (targetYaw - this.yaw) - damping * this.velYaw) * dt;
    this.velPitch += (stiffness * (targetPitch - this.pitch) - damping * this.velPitch) * dt;
    this.yaw = clamp(this.yaw + this.velYaw * dt, -0.60, 0.60);
    this.pitch = clamp(this.pitch + this.velPitch * dt, -0.44, 0.44);

    const sphereRadius = 1.38;
    const pupilSx = sphereRadius * Math.sin(this.yaw) * Math.cos(this.pitch);
    const pupilSy = sphereRadius * Math.sin(this.pitch);
    const distPupil = Math.hypot(mx - pupilSx, my - pupilSy);
    const distCenter = Math.hypot(mx * 0.70, my);
    const inWindow = mx >= -aspect * 1.10 && mx <= aspect * 1.10 && my >= -1.10 && my <= 1.10;
    let targetThreat = 0;

    if (inWindow) {
      const proxC = clamp(1 - distCenter / 1.05, 0, 1);
      const proxP = clamp(1 - distPupil / 0.52, 0, 1);
      targetThreat = Math.max(proxC * 0.55, proxP);
      if (distPupil < 0.24) {
        this.stareCooldown -= dt;
        if (this.stareCooldown <= 0) {
          if (automatic) this.glitch = Math.max(this.glitch, 0.48);
          this.stareCooldown = 2 + this.random() * 1.2;
        }
      } else {
        this.stareCooldown = Math.min(1.4, this.stareCooldown + dt * 0.8);
      }
    } else {
      targetThreat = 0;
      this.stareCooldown = 1.4;
    }

    const rate = targetThreat > this.threat ? 6 : 3;
    this.threat += (targetThreat - this.threat) * Math.min(1, dt * rate);

    if (automatic && speed > 9.5 && inWindow) {
      const whip = clamp((speed - 9.5) / 16, 0.22, 0.65);
      this.glitch = Math.max(this.glitch, whip);
    }
    this.glitch = Math.max(0, this.glitch - dt * 3.8);

    const hippus = automatic ? 0.022 * Math.sin(t * 3.1) + 0.012 * Math.cos(t * 5.5) : 0;
    const targetPupil = clamp(1.08 - 0.40 * Math.pow(this.threat, 1.2) + hippus, 0.58, 1.16);
    this.pupilScale += (targetPupil - this.pupilScale) * Math.min(1, dt * 7.5);

    if (automatic && !this.isBlinking && nowSeconds >= this.nextBlink) {
      this.isBlinking = true;
      this.blinkPhase = 0;
      if (this.doubleBlink) {
        this.doubleBlink = false;
        this.nextBlink = nowSeconds + 3 + this.random() * 2.8;
      } else if (this.random() < 0.18) {
        this.doubleBlink = true;
        this.nextBlink = nowSeconds + 0.25;
      } else {
        this.nextBlink = nowSeconds + 2.9 + this.random() * 2.9;
      }
    }

    let manualBlink = 0;
    if (this.isBlinking) {
      this.blinkPhase += dt / 0.19;
      if (this.blinkPhase >= 1) {
        this.isBlinking = false;
        this.blinkPhase = 0;
      } else {
        const phase = this.blinkPhase;
        manualBlink = phase < 0.35
          ? Math.pow(Math.sin((phase / 0.35) * Math.PI * 0.5), 0.8)
          : Math.pow(Math.cos(((phase - 0.35) / 0.65) * Math.PI * 0.5), 1.5);
      }
    }

    const squint = 0.20 * Math.pow(this.threat, 1.35);
    const baseOpen = clamp(0.86 - squint, 0.54, 0.88);
    this.lidOpen = clamp(baseOpen * (1 - manualBlink), 0.02, 0.88);

    return {
      yaw: this.yaw,
      pitch: this.pitch,
      pupilScale: this.pupilScale,
      lidOpen: this.lidOpen,
      threat: this.threat,
      glitch: this.glitch,
    };
  }
}
