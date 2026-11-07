export interface BookingContext {
  token_hash: string;
  reservation_id: string;
  csrf_token: string;
  expires_at: string;
}
declare module 'express-serve-static-core' {
  interface Request {
    booking?: BookingContext;
  }
}
