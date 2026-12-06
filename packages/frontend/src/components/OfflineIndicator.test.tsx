import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { OfflineIndicator } from './OfflineIndicator';

describe('OfflineIndicator', () => {
  it('renders nothing while online', () => {
    render(<OfflineIndicator />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows an honest offline banner when the browser goes offline', () => {
    render(<OfflineIndicator />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status')).toBeDefined();
    expect(screen.getByText(/you are offline/i)).toBeDefined();
    expect(screen.getByText(/changes cannot be saved/i)).toBeDefined();
  });

  it('hides the banner again when the connection returns', () => {
    render(<OfflineIndicator />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status')).toBeDefined();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
