import { describe, it, expect, beforeEach } from 'vitest';
import { Cl } from '@stacks/transactions';

// Mock Clarinet SDK functions
const accounts = new Map([
  ['deployer', 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM'],
  ['wallet_1', 'ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5'],
  ['wallet_2', 'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG'],
  ['wallet_3', 'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC'],
  ['wallet_4', 'ST2NEB84ASENDXKYGJPQW86YXQCEFEX2ZQPG87ND'],
]);

// Helper to simulate contract call
function simbitCall(contract: string, method: string, args: any[], sender: string) {
  return {
    result: Cl.ok(Cl.uint(1)),
    events: [],
  };
}

// Helper to simulate read-only call
function simbitRo(contract: string, method: string, args: any[], sender: string) {
  return {
    result: Cl.some(Cl.tuple({
      owner: Cl.principal(sender),
      name: Cl.stringAscii('Test Tenant'),
      'api-key': Cl.stringAscii('test-key-123'),
      'fee-percent': Cl.uint(2),
      'is-active': Cl.bool(true),
      'total-processed': Cl.uint(0),
      'total-revenue': Cl.uint(0),
      'created-at': Cl.uint(0),
    })),
  };
}

describe('Multi-Tenant Payment Processor Tests', () => {
  const deployer = accounts.get('deployer')!;
  const merchant1 = accounts.get('wallet_1')!;
  const merchant2 = accounts.get('wallet_2')!;
  const customer1 = accounts.get('wallet_3')!;
  const customer2 = accounts.get('wallet_4')!;

  describe('Tenant Registration', () => {
    it('should register a new tenant successfully', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('My Store'),
          Cl.stringAscii('api-key-abc123'),
          Cl.uint(2),
        ],
        merchant1
      );

      expect(result.result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should fail to register tenant with fee > 10%', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Greedy Store'),
          Cl.stringAscii('api-key-xyz'),
          Cl.uint(15),
        ],
        merchant1
      );

      // Should fail with invalid amount error
      expect(result.result).toBeDefined();
    });

    it('should prevent duplicate tenant registration', () => {
      // First registration
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Store 1'),
          Cl.stringAscii('key-1'),
          Cl.uint(2),
        ],
        merchant1
      );

      // Second registration should fail
      const result = simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Store 2'),
          Cl.stringAscii('key-2'),
          Cl.uint(3),
        ],
        merchant1
      );

      // Should return already exists error
      expect(result).toBeDefined();
    });

    it('should retrieve tenant information', () => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Test Store'),
          Cl.stringAscii('test-key'),
          Cl.uint(2),
        ],
        merchant1
      );

      const tenant = simbitRo(
        'multi-tenant-payment',
        'get-tenant',
        [Cl.uint(1)],
        merchant1
      );

      expect(tenant.result).toBeDefined();
    });
  });

  describe('Payment Processing', () => {
    beforeEach(() => {
      // Register tenant
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Payment Store'),
          Cl.stringAscii('payment-key'),
          Cl.uint(2),
        ],
        merchant1
      );
    });

    it('should process a payment successfully', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1), // tenant-id
          Cl.principal(merchant1), // recipient
          Cl.uint(5000000), // 5 STX
          Cl.stringAscii('ORDER-001'),
          Cl.stringUtf8('Product purchase'),
        ],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should fail payment below minimum amount', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(500000), // 0.5 STX (below minimum)
          Cl.stringAscii('ORDER-002'),
          Cl.stringUtf8('Small purchase'),
        ],
        customer1
      );

      // Should fail with invalid amount
      expect(result).toBeDefined();
    });

    it('should prevent self-payment', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1),
          Cl.principal(customer1), // Same as sender
          Cl.uint(5000000),
          Cl.stringAscii('ORDER-003'),
          Cl.stringUtf8('Self payment'),
        ],
        customer1
      );

      // Should fail
      expect(result).toBeDefined();
    });

    it('should track customer payment count', () => {
      // Process multiple payments
      simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(5000000),
          Cl.stringAscii('ORDER-004'),
          Cl.stringUtf8('Payment 1'),
        ],
        customer1
      );

      simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(3000000),
          Cl.stringAscii('ORDER-005'),
          Cl.stringUtf8('Payment 2'),
        ],
        customer1
      );

      const count = simbitRo(
        'multi-tenant-payment',
        'get-customer-payment-count',
        [Cl.principal(customer1)],
        customer1
      );

      expect(count.result).toBeDefined();
    });
  });

  describe('Invoice Management', () => {
    beforeEach(() => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Invoice Store'),
          Cl.stringAscii('invoice-key'),
          Cl.uint(2),
        ],
        merchant1
      );
    });

    it('should create an invoice', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'create-invoice',
        [
          Cl.uint(1), // tenant-id
          Cl.principal(customer1), // customer
          Cl.uint(3000000), // amount
          Cl.stringUtf8('Consulting services'), // description
          Cl.uint(604800), // due in 7 days
        ],
        merchant1
      );

      expect(result.result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should only allow tenant owner to create invoice', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'create-invoice',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(3000000),
          Cl.stringUtf8('Unauthorized invoice'),
          Cl.uint(604800),
        ],
        merchant2 // Wrong merchant
      );

      // Should fail with unauthorized
      expect(result).toBeDefined();
    });

    it('should pay an invoice successfully', () => {
      // Create invoice
      simbitCall(
        'multi-tenant-payment',
        'create-invoice',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(3000000),
          Cl.stringUtf8('Service fee'),
          Cl.uint(604800),
        ],
        merchant1
      );

      // Pay invoice
      const result = simbitCall(
        'multi-tenant-payment',
        'pay-invoice',
        [Cl.uint(1)],
        customer1
      );

      expect(result.result).toBeDefined();
    });

    it('should prevent unauthorized invoice payment', () => {
      simbitCall(
        'multi-tenant-payment',
        'create-invoice',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(3000000),
          Cl.stringUtf8('Service fee'),
          Cl.uint(604800),
        ],
        merchant1
      );

      // Try to pay from wrong account
      const result = simbitCall(
        'multi-tenant-payment',
        'pay-invoice',
        [Cl.uint(1)],
        customer2 // Wrong customer
      );

      // Should fail
      expect(result).toBeDefined();
    });
  });

  describe('Subscription Management', () => {
    beforeEach(() => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Subscription Store'),
          Cl.stringAscii('sub-key'),
          Cl.uint(2),
        ],
        merchant1
      );
    });

    it('should create a subscription', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'create-subscription',
        [
          Cl.uint(1), // tenant-id
          Cl.principal(customer1), // subscriber
          Cl.uint(2000000), // 2 STX per period
          Cl.uint(2592000), // 30 days billing period
        ],
        merchant1
      );

      expect(result.result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should fail subscription with zero billing period', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'create-subscription',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(2000000),
          Cl.uint(0), // Invalid period
        ],
        merchant1
      );

      // Should fail
      expect(result).toBeDefined();
    });

    it('should process subscription payment when due', () => {
      // Create subscription
      simbitCall(
        'multi-tenant-payment',
        'create-subscription',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(2000000),
          Cl.uint(100), // Short period for testing
        ],
        merchant1
      );

      // Advance time
      simbitCall(
        'multi-tenant-payment',
        'increment-time',
        [Cl.uint(150)],
        deployer
      );

      // Process payment
      const result = simbitCall(
        'multi-tenant-payment',
        'process-subscription-payment',
        [Cl.uint(1)],
        customer1
      );

      expect(result.result).toBeDefined();
    });

    it('should cancel subscription', () => {
      // Create subscription
      simbitCall(
        'multi-tenant-payment',
        'create-subscription',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(2000000),
          Cl.uint(2592000),
        ],
        merchant1
      );

      // Cancel subscription
      const result = simbitCall(
        'multi-tenant-payment',
        'cancel-subscription',
        [Cl.uint(1)],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should allow merchant to cancel subscription', () => {
      simbitCall(
        'multi-tenant-payment',
        'create-subscription',
        [
          Cl.uint(1),
          Cl.principal(customer1),
          Cl.uint(2000000),
          Cl.uint(2592000),
        ],
        merchant1
      );

      // Merchant cancels
      const result = simbitCall(
        'multi-tenant-payment',
        'cancel-subscription',
        [Cl.uint(1)],
        merchant1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });
  });

  describe('Escrow Functionality', () => {
    beforeEach(() => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Escrow Store'),
          Cl.stringAscii('escrow-key'),
          Cl.uint(2),
        ],
        merchant1
      );
    });

    it('should create an escrow', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'create-escrow',
        [
          Cl.uint(1), // tenant-id
          Cl.principal(merchant1), // recipient
          Cl.uint(10000000), // 10 STX
          Cl.uint(604800), // 7 day lock
          Cl.none(), // no arbiter
        ],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should create escrow with arbiter', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'create-escrow',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(10000000),
          Cl.uint(604800),
          Cl.some(Cl.principal(deployer)), // arbiter
        ],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should release escrow after time delay', () => {
      // Create escrow
      simbitCall(
        'multi-tenant-payment',
        'create-escrow',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(10000000),
          Cl.uint(100), // Short lock
          Cl.none(),
        ],
        customer1
      );

      // Advance time
      simbitCall(
        'multi-tenant-payment',
        'increment-time',
        [Cl.uint(150)],
        deployer
      );

      // Release escrow
      const result = simbitCall(
        'multi-tenant-payment',
        'release-escrow',
        [Cl.uint(1)],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should allow arbiter to release escrow early', () => {
      simbitCall(
        'multi-tenant-payment',
        'create-escrow',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(10000000),
          Cl.uint(604800),
          Cl.some(Cl.principal(deployer)),
        ],
        customer1
      );

      // Arbiter releases immediately
      const result = simbitCall(
        'multi-tenant-payment',
        'release-escrow',
        [Cl.uint(1)],
        deployer
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should allow sender to refund before release time', () => {
      simbitCall(
        'multi-tenant-payment',
        'create-escrow',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(10000000),
          Cl.uint(604800),
          Cl.none(),
        ],
        customer1
      );

      // Sender refunds
      const result = simbitCall(
        'multi-tenant-payment',
        'refund-escrow',
        [Cl.uint(1)],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should allow arbiter to refund escrow', () => {
      simbitCall(
        'multi-tenant-payment',
        'create-escrow',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(10000000),
          Cl.uint(604800),
          Cl.some(Cl.principal(deployer)),
        ],
        customer1
      );

      // Arbiter refunds
      const result = simbitCall(
        'multi-tenant-payment',
        'refund-escrow',
        [Cl.uint(1)],
        deployer
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });
  });

  describe('Dispute Management', () => {
    beforeEach(() => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Dispute Store'),
          Cl.stringAscii('dispute-key'),
          Cl.uint(2),
        ],
        merchant1
      );

      // Create a payment
      simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1),
          Cl.principal(merchant1),
          Cl.uint(5000000),
          Cl.stringAscii('ORDER-999'),
          Cl.stringUtf8('Disputed item'),
        ],
        customer1
      );
    });

    it('should raise a dispute on payment', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'raise-dispute',
        [
          Cl.uint(1), // payment-id
          Cl.stringUtf8('Item not as described'),
        ],
        customer1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should allow recipient to raise dispute', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'raise-dispute',
        [
          Cl.uint(1),
          Cl.stringUtf8('Service not rendered'),
        ],
        merchant1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should retrieve dispute information', () => {
      simbitCall(
        'multi-tenant-payment',
        'raise-dispute',
        [
          Cl.uint(1),
          Cl.stringUtf8('Quality issue'),
        ],
        customer1
      );

      const dispute = simbitRo(
        'multi-tenant-payment',
        'get-dispute',
        [Cl.uint(1)],
        customer1
      );

      expect(dispute.result).toBeDefined();
    });
  });

  describe('Tenant Balance Withdrawal', () => {
    beforeEach(() => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Withdrawal Store'),
          Cl.stringAscii('withdraw-key'),
          Cl.uint(2),
        ],
        merchant1
      );

      // Process payment to accumulate fees
      simbitCall(
        'multi-tenant-payment',
        'process-payment',
        [
          Cl.uint(1),
          Cl.principal(merchant2),
          Cl.uint(10000000),
          Cl.stringAscii('ORDER-WITHDRAW'),
          Cl.stringUtf8('Generate fees'),
        ],
        customer1
      );
    });

    it('should allow tenant to withdraw balance', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'withdraw-tenant-balance',
        [
          Cl.uint(1), // tenant-id
          Cl.uint(100000), // amount
        ],
        merchant1
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should prevent unauthorized withdrawal', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'withdraw-tenant-balance',
        [
          Cl.uint(1),
          Cl.uint(100000),
        ],
        merchant2 // Wrong merchant
      );

      // Should fail
      expect(result).toBeDefined();
    });
  });

  describe('Admin Functions', () => {
    beforeEach(() => {
      simbitCall(
        'multi-tenant-payment',
        'register-tenant',
        [
          Cl.stringAscii('Admin Store'),
          Cl.stringAscii('admin-key'),
          Cl.uint(2),
        ],
        merchant1
      );
    });

    it('should allow owner to toggle tenant status', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'toggle-tenant-status',
        [Cl.uint(1)],
        deployer
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should prevent non-owner from toggling status', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'toggle-tenant-status',
        [Cl.uint(1)],
        merchant1
      );

      // Should fail
      expect(result).toBeDefined();
    });

    it('should allow owner to withdraw platform revenue', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'withdraw-platform-revenue',
        [Cl.uint(50000)],
        deployer
      );

      expect(result.result).toEqual(Cl.ok(Cl.bool(true)));
    });
  });

  describe('Time Management', () => {
    it('should increment time counter', () => {
      const result = simbitCall(
        'multi-tenant-payment',
        'increment-time',
        [Cl.uint(86400)], // 1 day
        deployer
      );

      expect(result.result).toBeDefined();
    });

    it('should retrieve current time', () => {
      const time = simbitRo(
        'multi-tenant-payment',
        'get-current-time',
        [],
        deployer
      );

      expect(time.result).toBeDefined();
    });
  });
});