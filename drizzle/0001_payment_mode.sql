ALTER TABLE registrations ADD COLUMN payment_mode TEXT
  CHECK (payment_mode IN ('upi_link', 'upi_qr', 'upi_id', 'other'));
