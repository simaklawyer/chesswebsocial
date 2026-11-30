import { describe, expect, it } from 'vitest';
import { CanvasChessRenderer } from '../../src/render/CanvasChessRenderer';
import { createChessScene } from '../../src/render/scene';
import { Chess } from 'chess.js';

function fakeCanvas(width = 320, height = 320) {
  return {
    style: { width: '', height: '' },
    width: 0,
    height: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) }),
  } as unknown as HTMLCanvasElement;
}

describe('Canvas renderer coordinates', () => {
  it('maps the bottom-left and bottom-right cells correctly in White orientation', () => {
    const canvas = fakeCanvas();
    const renderer = new CanvasChessRenderer(canvas);
    renderer.resize(320, 1);
    renderer.setScene(createChessScene(new Chess(), { orientation: 'white' }));
    expect(renderer.clientToSquare(38.375, 281.625)).toBe('a1');
    expect(renderer.clientToSquare(281.625, 281.625)).toBe('h1');
    expect(renderer.clientToSquare(38.375, 38.375)).toBe('a8');
    expect(renderer.clientToSquare(281.625, 38.375)).toBe('h8');
  });

  it('flips board coordinates for Black while keeping board files correctly oriented', () => {
    const canvas = fakeCanvas();
    const renderer = new CanvasChessRenderer(canvas);
    renderer.resize(320, 1);
    renderer.setScene(createChessScene(new Chess(), { orientation: 'black' }));
    expect(renderer.clientToSquare(38.375, 38.375)).toBe('h1');
    expect(renderer.clientToSquare(281.625, 281.625)).toBe('a8');
  });

  it('returns null for the frame/gutter and invalid square names', () => {
    const canvas = fakeCanvas();
    const renderer = new CanvasChessRenderer(canvas);
    renderer.resize(320, 1);
    expect(renderer.clientToSquare(0, 0)).toBeNull();
    expect(renderer.squareCenter('i4')).toBeNull();
    expect(renderer.squareCenter('a0')).toBeNull();
  });

  it('handles CSS scaling and high-DPI backing-store sizing', () => {
    const canvas = fakeCanvas(640, 640);
    const renderer = new CanvasChessRenderer(canvas);
    renderer.resize(320, 4);
    expect(canvas.width).toBe(960);
    expect(canvas.height).toBe(960);
    expect(canvas.style.width).toBe('320px');
    expect(renderer.clientToSquare(76.75, 563.25)).toBe('a1');
    expect(renderer.squareCenter('a8')).toEqual({ x: 76.75, y: 76.75 });
  });
});
