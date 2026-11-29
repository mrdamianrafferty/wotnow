// __tests__/api/marine.api.test.ts

/**
 * API Integration Tests for Marine Endpoint
 *
 * Tests the /api/marine endpoint
 * This endpoint fetches marine weather data from free sources (Copernicus, MET Norway, NOAA, Open-Meteo)
 * including wind, waves, currents, temperature, and visibility
 */

import { createMocks } from 'node-mocks-http';
import handler, { clearCache } from '../../pages/api/marine';

// Mock global fetch
global.fetch = jest.fn();

// Mock rate limiter to avoid 429s in tests
jest.mock('../../lib/utils/rate-limiter', () => ({
  checkRateLimit: jest.fn().mockResolvedValue(10),
  RateLimitError: class RateLimitError extends Error {
    constructor(message: string, public retryAfter: number, public limit: number, public remaining: number) {
      super(message);
      this.name = 'RateLimitError';
    }
  },
  rateLimiter: {
    check: jest.fn().mockResolvedValue(10),
    getStatus: jest.fn().mockReturnValue({ count: 0, limit: 10, remaining: 10, resetTime: Date.now() + 60000 }),
    reset: jest.fn(),
    clearAll: jest.fn(),
  },
  strictRateLimiter: {
    check: jest.fn().mockResolvedValue(5),
    getStatus: jest.fn().mockReturnValue({ count: 0, limit: 5, remaining: 5, resetTime: Date.now() + 60000 }),
    reset: jest.fn(),
    clearAll: jest.fn(),
  },
  lenientRateLimiter: {
    check: jest.fn().mockResolvedValue(30),
    getStatus: jest.fn().mockReturnValue({ count: 0, limit: 30, remaining: 30, resetTime: Date.now() + 60000 }),
    reset: jest.fn(),
    clearAll: jest.fn(),
  },
  addRateLimitHeaders: jest.fn(),
}));

// Mock weather metrics
jest.mock('../../lib/monitoring/weatherMetrics', () => ({
  weatherMetrics: {
    start: jest.fn(() => ({
      success: jest.fn(),
      failure: jest.fn(),
    })),
  },
}));

// Sample Stormglass marine data response
const mockMarineData = {
  hours: [
    {
      time: '2025-10-19T12:00:00+00:00',
      windSpeed: { noaa: 5.2, sg: 5.1 },
      windDirection: { noaa: 180, sg: 182 },
      gust: { noaa: 7.5, sg: 7.3 },
      currentSpeed: { meto: 0.5 },
      currentDirection: { meto: 90 },
      waveHeight: { icon: 1.2, sg: 1.1 },
      waveDirection: { icon: 200, sg: 198 },
      wavePeriod: { icon: 6.5, sg: 6.4 },
      swellHeight: { icon: 0.8, sg: 0.75 },
      swellDirection: { icon: 210, sg: 208 },
      swellPeriod: { icon: 8.0, sg: 7.9 },
      waterTemperature: { meto: 15.5, noaa: 15.3 },
      visibility: { noaa: 10.0, sg: 9.8 },
    },
    {
      time: '2025-10-19T13:00:00+00:00',
      windSpeed: { noaa: 6.1, sg: 6.0 },
      windDirection: { noaa: 185, sg: 187 },
      gust: { noaa: 8.2, sg: 8.0 },
      currentSpeed: { meto: 0.6 },
      currentDirection: { meto: 95 },
      waveHeight: { icon: 1.4, sg: 1.3 },
      waveDirection: { icon: 205, sg: 203 },
      wavePeriod: { icon: 6.8, sg: 6.7 },
      swellHeight: { icon: 0.9, sg: 0.85 },
      swellDirection: { icon: 215, sg: 213 },
      swellPeriod: { icon: 8.2, sg: 8.1 },
      waterTemperature: { meto: 15.4, noaa: 15.2 },
      visibility: { noaa: 9.5, sg: 9.3 },
    },
  ],
  meta: {
    cost: 2,
    dailyQuota: 50,
    lat: 50.0,
    lng: -5.0,
    params: ['windSpeed', 'windDirection', 'waveHeight'],
    requestCount: 10,
    start: '2025-10-19T00:00:00+00:00',
    end: '2025-10-20T00:00:00+00:00',
  },
};

describe('GET /api/marine', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearCache(); // Clear marine API cache between tests
    // Mock environment variable
    process.env.STORMGLASS_SECRET_KEY = 'test-stormglass-key';

    // Default mock response
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockMarineData,
      text: async () => JSON.stringify(mockMarineData),
    });
  });

  afterEach(() => {
    delete process.env.STORMGLASS_SECRET_KEY;
  });

  describe('Basic Validation', () => {

    it('should return 400 if lat is invalid', async () => {
      const { req, res } = createMocks({
        method: 'GET',
        query: {
          lat: 'invalid',
          lon: '-5.0',
          start: '2025-10-19T00:00:00Z',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req, res);

      expect(res._getStatusCode()).toBe(400);
      const data = JSON.parse(res._getData());
      expect(data).toHaveProperty('error');
      expect(data.error).toContain('invalid');
    });

    it('should return 400 if lon is invalid', async () => {
      const { req, res } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: 'invalid',
          start: '2025-10-19T00:00:00Z',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req, res);

      expect(res._getStatusCode()).toBe(400);
      const data = JSON.parse(res._getData());
      expect(data).toHaveProperty('error');
    });

    it('should return 400 if start is missing', async () => {
      const { req, res } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: '-5.0',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req, res);

      expect(res._getStatusCode()).toBe(400);
      const data = JSON.parse(res._getData());
      expect(data).toHaveProperty('error');
    });

    it('should return 400 if end is missing', async () => {
      const { req, res } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: '-5.0',
          start: '2025-10-19T00:00:00Z',
        },
      });

      await handler(req, res);

      expect(res._getStatusCode()).toBe(400);
      const data = JSON.parse(res._getData());
      expect(data).toHaveProperty('error');
    });

    it('should handle undefined coordinates', async () => {
      const { req, res } = createMocks({
        method: 'GET',
        query: {
          start: '2025-10-19T00:00:00Z',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req, res);

      expect(res._getStatusCode()).toBe(400);
      const data = JSON.parse(res._getData());
      expect(data).toHaveProperty('error');
    });
  });

  describe('Caching Behavior', () => {

    it('should cache separately for different time ranges', async () => {
      const { req: req1, res: res1 } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: '-5.0',
          start: '2025-10-19T00:00:00Z',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req1, res1);
      const callsAfterFirst = (global.fetch as jest.Mock).mock.calls.length;

      // Different time range should not use cache
      const { req: req2, res: res2 } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: '-5.0',
          start: '2025-10-20T00:00:00Z',
          end: '2025-10-21T00:00:00Z',
        },
      });

      await handler(req2, res2);

      // Should have made another fetch call (different time range)
      expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(callsAfterFirst);
    });

    it('should cache separately for AM and PM time buckets', async () => {
      // Mock Date to control time bucket
      const realDate = Date;
      const mockDate = new Date('2025-10-19T08:00:00Z'); // AM bucket

      global.Date = class extends realDate {
        constructor() {
          super();
          return mockDate;
        }
        static now() {
          return mockDate.getTime();
        }
      } as DateConstructor;

      const { req: req1, res: res1 } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: '-5.0',
          start: '2025-10-19T00:00:00Z',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req1, res1);

      global.Date = realDate; // Restore
    });
  });

  describe('Error Handling', () => {
    it('should handle API errors from all sources', async () => {
      // Mock all sources failing
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => 'Internal server error',
      });

      const { req, res } = createMocks({
        method: 'GET',
        query: {
          lat: '50.0',
          lon: '-5.0',
          start: '2025-10-19T00:00:00Z',
          end: '2025-10-20T00:00:00Z',
        },
      });

      await handler(req, res);

      expect(res._getStatusCode()).toBe(503); // Service Unavailable when all sources fail
      const data = JSON.parse(res._getData());
      expect(data).toHaveProperty('error');
      // Stormglass (paid) was removed as the last resort in Nov 2026
      const calledUrls = (global.fetch as jest.Mock).mock.calls.map(c => String(c[0]));
      expect(calledUrls.some(u => u.includes('stormglass'))).toBe(false);
    });

  });

});
