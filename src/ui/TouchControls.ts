import type { MovementInput } from '../types/index.ts';

export interface TouchControlsOptions {
  actionLabel?: string;
  onAction?: () => void;
}

const JOYSTICK_MAX_RADIUS = 44;
const JOYSTICK_DEADZONE = 0.14;

export class TouchControls {
  private readonly root: HTMLElement;
  private readonly joystickZoneEl: HTMLElement;
  private readonly joystickBaseEl: HTMLElement;
  private readonly joystickKnobEl: HTMLElement;
  private readonly actionBtnEl: HTMLButtonElement | null = null;

  private activePointerId: number | null = null;
  private originX = 82;
  private originY = 560;
  private moveX = 0;
  private moveZ = 0;
  private hasTouchActivity = false;
  private forceVisible: boolean | null = null;

  private readonly onWindowResize: () => void;
  private readonly onWindowTouchDetect: (e: PointerEvent) => void;
  private readonly onWindowTouchStart: () => void;

  constructor(container: HTMLElement, options: TouchControlsOptions = {}) {
    this.root = document.createElement('div');
    this.root.className = 'cg-touch-layer is-hidden';

    // Left virtual joystick zone
    this.joystickZoneEl = document.createElement('div');
    this.joystickZoneEl.className = 'cg-joystick-zone';

    this.joystickBaseEl = document.createElement('div');
    this.joystickBaseEl.className = 'cg-joystick-base';

    this.joystickKnobEl = document.createElement('div');
    this.joystickKnobEl.className = 'cg-joystick-knob';

    this.joystickBaseEl.appendChild(this.joystickKnobEl);
    this.joystickZoneEl.appendChild(this.joystickBaseEl);
    this.root.appendChild(this.joystickZoneEl);

    // Optional right-side action button for games that need a primary tap action
    if (options.onAction) {
      const actionsEl = document.createElement('div');
      actionsEl.className = 'cg-touch-actions';

      this.actionBtnEl = document.createElement('button');
      this.actionBtnEl.type = 'button';
      this.actionBtnEl.className = 'cg-touch-action-btn';
      this.actionBtnEl.textContent = options.actionLabel ?? 'ACTION';
      this.actionBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        options.onAction?.();
      });

      actionsEl.appendChild(this.actionBtnEl);
      this.root.appendChild(actionsEl);
    }

    container.appendChild(this.root);

    this.bindJoystickEvents();

    this.onWindowResize = () => {
      this.positionRestingJoystick();
      this.syncVisibility();
    };
    this.onWindowTouchDetect = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.hasTouchActivity = true;
        this.syncVisibility();
      }
    };
    this.onWindowTouchStart = () => {
      this.hasTouchActivity = true;
      this.syncVisibility();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.onWindowResize);
      window.addEventListener('pointerdown', this.onWindowTouchDetect, { passive: true });
      window.addEventListener('touchstart', this.onWindowTouchStart, { passive: true });
    }

    this.positionRestingJoystick();
    this.syncVisibility();
  }

  private isTouchEnvironment(): boolean {
    if (typeof window === 'undefined') return false;
    if (this.hasTouchActivity) return true;
    // Only auto-show before a touch event on genuine mobile/tablet touch-first devices (never PC mouse desktops)
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse) and (hover: none)').matches
    );
  }

  public setForceVisible(visible: boolean | null): void {
    this.forceVisible = visible;
    this.syncVisibility();
  }

  public syncVisibility(): void {
    const show = this.forceVisible !== null ? this.forceVisible : this.isTouchEnvironment();
    if (show) {
      this.root.classList.remove('is-hidden');
    } else {
      this.root.classList.add('is-hidden');
      this.resetJoystick();
    }
  }

  private positionRestingJoystick(): void {
    const h = typeof window !== 'undefined' ? window.innerHeight : 720;
    this.originX = 82;
    this.originY = Math.max(120, h - 96);
    if (this.activePointerId === null) {
      this.joystickBaseEl.style.left = `${this.originX}px`;
      this.joystickBaseEl.style.top = `${this.originY}px`;
      this.joystickBaseEl.style.opacity = '0.72';
      this.joystickKnobEl.style.transform = 'translate(0px, 0px)';
    }
  }

  public resetJoystick(): void {
    this.activePointerId = null;
    this.moveX = 0;
    this.moveZ = 0;
    this.positionRestingJoystick();
  }

  private updateStickFromPointer(clientX: number, clientY: number): void {
    const dx = clientX - this.originX;
    const dy = clientY - this.originY;
    const dist = Math.hypot(dx, dy);

    const clamped = Math.min(JOYSTICK_MAX_RADIUS, dist);
    const nx = dist > 1e-4 ? dx / dist : 0;
    const ny = dist > 1e-4 ? dy / dist : 0;

    const knobX = nx * clamped;
    const knobY = ny * clamped;
    this.joystickKnobEl.style.transform = `translate(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px)`;

    const normMag = clamped / JOYSTICK_MAX_RADIUS;
    if (normMag < JOYSTICK_DEADZONE) {
      this.moveX = 0;
      this.moveZ = 0;
    } else {
      const scaled = (normMag - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
      this.moveX = nx * scaled;
      this.moveZ = ny * scaled;
    }
  }

  private bindJoystickEvents(): void {
    this.joystickZoneEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (this.activePointerId !== null) return;
      e.preventDefault();
      this.activePointerId = e.pointerId;
      this.hasTouchActivity = true;
      this.joystickZoneEl.setPointerCapture?.(e.pointerId);

      this.originX = e.clientX;
      this.originY = e.clientY;
      this.joystickBaseEl.style.left = `${this.originX}px`;
      this.joystickBaseEl.style.top = `${this.originY}px`;
      this.joystickBaseEl.style.opacity = '1';
      this.updateStickFromPointer(e.clientX, e.clientY);
    });

    this.joystickZoneEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      e.preventDefault();
      this.updateStickFromPointer(e.clientX, e.clientY);
    });

    const handleUp = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      e.preventDefault();
      if (this.joystickZoneEl.hasPointerCapture?.(e.pointerId)) {
        this.joystickZoneEl.releasePointerCapture(e.pointerId);
      }
      this.resetJoystick();
    };

    this.joystickZoneEl.addEventListener('pointerup', handleUp);
    this.joystickZoneEl.addEventListener('pointercancel', handleUp);
  }

  public getMovement(): MovementInput {
    return { x: this.moveX, z: this.moveZ };
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onWindowResize);
      window.removeEventListener('pointerdown', this.onWindowTouchDetect);
      window.removeEventListener('touchstart', this.onWindowTouchStart);
    }
    this.actionBtnEl?.remove();
    this.root.remove();
  }
}
