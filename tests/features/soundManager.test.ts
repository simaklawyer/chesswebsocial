import { describe, expect, it } from 'vitest';
import { SoundManager } from '../../src/services/audio/SoundManager';

describe('SoundManager state', () => {
  it('tracks mute reasons independently', () => {
    const sound = new SoundManager();
    sound.setMuted('ad', true);
    sound.setMuted('hidden', true);
    sound.setMuted('ad', false);
    expect(sound.muted).toBe(true);
    sound.setMuted('hidden', false);
    expect(sound.muted).toBe(false);
    sound.dispose();
  });

  it('does not play audio before it is unlocked and enabled', () => {
    const sound = new SoundManager();
    expect(() => sound.play('move')).not.toThrow();
    sound.setEnabled(false);
    expect(sound.muted).toBe(true);
    sound.setEnabled(true);
    expect(sound.muted).toBe(false);
    sound.dispose();
  });

  it('rejects empty mute reasons', () => {
    const sound = new SoundManager();
    expect(() => sound.setMuted(' ', true)).toThrow();
    sound.dispose();
  });
});
