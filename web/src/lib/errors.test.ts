import { describe, expect, it } from 'vitest';
import { classifyError } from './errors';

const dom = (name: string, message: string) => Object.assign(new Error(message), { name });

describe('classifyError', () => {
  it('recognises a cancelled port chooser', () => {
    expect(classifyError(dom('NotFoundError', 'No port selected by the user.'))).toBe('cancelled');
  });
  it('treats an AbortError (user pressed Stop) as cancelled', () => {
    expect(classifyError(dom('AbortError', 'Cancelled by the user'))).toBe('cancelled');
  });
  it('recognises a busy port and a lost device', () => {
    expect(classifyError(dom('NetworkError', "Failed to execute 'open' on 'SerialPort': Failed to open serial port."))).toBe('busy');
    expect(classifyError(dom('InvalidStateError', 'The port is already open.'))).toBe('busy');
    expect(classifyError(dom('NetworkError', 'The device has been lost.'))).toBe('lost');
  });
  it('recognises bootloader sync problems', () => {
    expect(classifyError(new Error('Failed to connect with the device'))).toBe('sync');
    expect(classifyError(new Error('Invalid head of packet (0x00)'))).toBe('sync');
  });
  it('falls back to unknown', () => {
    expect(classifyError(new Error('boom'))).toBe('unknown');
    expect(classifyError(undefined)).toBe('unknown');
  });
});
