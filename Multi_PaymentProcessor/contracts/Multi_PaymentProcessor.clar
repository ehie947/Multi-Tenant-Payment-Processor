;; Multi-Tenant Payment Processor Smart Contract
;; Enables multiple merchants to process payments with escrow, subscriptions, and invoicing

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-insufficient-balance (err u102))
(define-constant err-invalid-amount (err u103))
(define-constant err-already-exists (err u104))
(define-constant err-unauthorized (err u105))
(define-constant err-invalid-status (err u106))
(define-constant err-expired (err u107))
(define-constant err-not-ready (err u108))
(define-constant err-already-processed (err u109))
(define-constant err-invalid-tenant (err u110))
(define-constant err-tenant-suspended (err u111))
(define-constant err-invalid-period (err u112))

;; Status constants
(define-constant status-pending u0)
(define-constant status-completed u1)
(define-constant status-refunded u2)
(define-constant status-disputed u3)
(define-constant status-cancelled u4)

;; Subscription status
(define-constant sub-active u1)
(define-constant sub-paused u2)
(define-constant sub-cancelled u3)

;; Minimum amounts
(define-constant min-payment-amount u1000000) ;; 1 STX
(define-constant min-escrow-amount u1000000)

;; Platform fee (1%)
(define-constant platform-fee-percent u1)

;; Data Variables
(define-data-var payment-counter uint u0)
(define-data-var invoice-counter uint u0)
(define-data-var subscription-counter uint u0)
(define-data-var tenant-counter uint u0)
(define-data-var escrow-counter uint u0)
(define-data-var time-counter uint u0)
(define-data-var total-platform-revenue uint u0)

;; Data Maps

;; Tenant (Merchant) Management
(define-map tenants
    uint ;; tenant-id
    {
        owner: principal,
        name: (string-ascii 100),
        api-key: (string-ascii 64),
        fee-percent: uint,
        is-active: bool,
        total-processed: uint,
        total-revenue: uint,
        created-at: uint
    }
)

;; Tenant lookup by owner
(define-map tenant-by-owner principal uint)

;; Payment transactions
(define-map payments
    uint ;; payment-id
    {
        tenant-id: uint,
        payer: principal,
        recipient: principal,
        amount: uint,
        fee: uint,
        status: uint,
        reference: (string-ascii 100),
        metadata: (string-utf8 500),
        created-at: uint,
        completed-at: (optional uint)
    }
)

;; Invoices
(define-map invoices
    uint ;; invoice-id
    {
        tenant-id: uint,
        merchant: principal,
        customer: principal,
        amount: uint,
        description: (string-utf8 500),
        due-date: uint,
        status: uint,
        created-at: uint,
        paid-at: (optional uint),
        payment-id: (optional uint)
    }
)

;; Subscriptions
(define-map subscriptions
    uint ;; subscription-id
    {
        tenant-id: uint,
        merchant: principal,
        subscriber: principal,
        amount: uint,
        billing-period: uint,
        next-billing: uint,
        status: uint,
        total-payments: uint,
        created-at: uint,
        cancelled-at: (optional uint)
    }
)

;; Escrow transactions
(define-map escrows
    uint ;; escrow-id
    {
        tenant-id: uint,
        sender: principal,
        recipient: principal,
        amount: uint,
        release-time: uint,
        arbiter: (optional principal),
        status: uint,
        created-at: uint,
        released-at: (optional uint)
    }
)

;; Tenant balances
(define-map tenant-balances uint uint)

;; Customer payment history count
(define-map customer-payment-count principal uint)

;; Subscription payment tracking
(define-map subscription-payments
    {sub-id: uint, payment-num: uint}
    {
        amount: uint,
        paid-at: uint,
        payment-id: uint
    }
)

;; Dispute records
(define-map disputes
    uint ;; payment-id
    {
        raised-by: principal,
        reason: (string-utf8 500),
        raised-at: uint,
        resolved: bool,
        resolution: (optional (string-utf8 500))
    }
)

;; Read-only functions

(define-read-only (get-tenant (tenant-id uint))
    (ok (map-get? tenants tenant-id))
)

(define-read-only (get-tenant-by-owner (owner principal))
    (ok (map-get? tenant-by-owner owner))
)

(define-read-only (get-payment (payment-id uint))
    (ok (map-get? payments payment-id))
)

(define-read-only (get-invoice (invoice-id uint))
    (ok (map-get? invoices invoice-id))
)

(define-read-only (get-subscription (sub-id uint))
    (ok (map-get? subscriptions sub-id))
)

(define-read-only (get-escrow (escrow-id uint))
    (ok (map-get? escrows escrow-id))
)

(define-read-only (get-tenant-balance (tenant-id uint))
    (ok (default-to u0 (map-get? tenant-balances tenant-id)))
)

(define-read-only (get-current-time)
    (ok (var-get time-counter))
)

(define-read-only (get-platform-revenue)
    (ok (var-get total-platform-revenue))
)

(define-read-only (get-customer-payment-count (customer principal))
    (ok (default-to u0 (map-get? customer-payment-count customer)))
)

(define-read-only (get-dispute (payment-id uint))
    (ok (map-get? disputes payment-id))
)

;; Public functions

;; Register a new tenant (merchant)
(define-public (register-tenant (name (string-ascii 100)) (api-key (string-ascii 64)) (fee-percent uint))
    (let
        (
            (caller tx-sender)
            (new-tenant-id (+ (var-get tenant-counter) u1))
            (current-time (var-get time-counter))
        )
        ;; Check if tenant already exists
        (asserts! (is-none (map-get? tenant-by-owner caller)) err-already-exists)
        (asserts! (<= fee-percent u10) err-invalid-amount) ;; Max 10% tenant fee
        
        ;; Create tenant
        (map-set tenants new-tenant-id {
            owner: caller,
            name: name,
            api-key: api-key,
            fee-percent: fee-percent,
            is-active: true,
            total-processed: u0,
            total-revenue: u0,
            created-at: current-time
        })
        
        (map-set tenant-by-owner caller new-tenant-id)
        (var-set tenant-counter new-tenant-id)
        
        (ok new-tenant-id)
    )
)

;; Process a payment
(define-public (process-payment 
    (tenant-id uint) 
    (recipient principal) 
    (amount uint) 
    (reference (string-ascii 100)) 
    (metadata (string-utf8 500)))
    (let
        (
            (caller tx-sender)
            (tenant-info (unwrap! (map-get? tenants tenant-id) err-invalid-tenant))
            (platform-fee (/ (* amount platform-fee-percent) u100))
            (tenant-fee (/ (* amount (get fee-percent tenant-info)) u100))
            (total-fees (+ platform-fee tenant-fee))
            (net-amount (- amount total-fees))
            (payment-id (+ (var-get payment-counter) u1))
            (current-time (var-get time-counter))
        )
        ;; Validations
        (asserts! (get is-active tenant-info) err-tenant-suspended)
        (asserts! (>= amount min-payment-amount) err-invalid-amount)
        (asserts! (not (is-eq caller recipient)) err-invalid-amount)
        
        ;; Transfer to recipient
        (try! (stx-transfer? net-amount caller recipient))
        
        ;; Transfer platform fee to contract
        (try! (stx-transfer? platform-fee caller (as-contract tx-sender)))
        
        ;; Transfer tenant fee to tenant balance
        (try! (stx-transfer? tenant-fee caller (as-contract tx-sender)))
        
        ;; Update balances
        (var-set total-platform-revenue (+ (var-get total-platform-revenue) platform-fee))
        (map-set tenant-balances tenant-id 
            (+ (default-to u0 (map-get? tenant-balances tenant-id)) tenant-fee))
        
        ;; Store payment record
        (map-set payments payment-id {
            tenant-id: tenant-id,
            payer: caller,
            recipient: recipient,
            amount: amount,
            fee: total-fees,
            status: status-completed,
            reference: reference,
            metadata: metadata,
            created-at: current-time,
            completed-at: (some current-time)
        })
        
        ;; Update tenant stats
        (map-set tenants tenant-id
            (merge tenant-info {
                total-processed: (+ (get total-processed tenant-info) u1),
                total-revenue: (+ (get total-revenue tenant-info) tenant-fee)
            })
        )
        
        ;; Update customer payment count
        (map-set customer-payment-count caller 
            (+ (default-to u0 (map-get? customer-payment-count caller)) u1))
        
        (var-set payment-counter payment-id)
        
        (ok payment-id)
    )
)

;; Create an invoice
(define-public (create-invoice 
    (tenant-id uint)
    (customer principal)
    (amount uint)
    (description (string-utf8 500))
    (due-offset uint))
    (let
        (
            (caller tx-sender)
            (tenant-info (unwrap! (map-get? tenants tenant-id) err-invalid-tenant))
            (invoice-id (+ (var-get invoice-counter) u1))
            (current-time (var-get time-counter))
            (due-date (+ current-time due-offset))
        )
        ;; Validations
        (asserts! (is-eq caller (get owner tenant-info)) err-unauthorized)
        (asserts! (get is-active tenant-info) err-tenant-suspended)
        (asserts! (>= amount min-payment-amount) err-invalid-amount)
        
        ;; Create invoice
        (map-set invoices invoice-id {
            tenant-id: tenant-id,
            merchant: caller,
            customer: customer,
            amount: amount,
            description: description,
            due-date: due-date,
            status: status-pending,
            created-at: current-time,
            paid-at: none,
            payment-id: none
        })
        
        (var-set invoice-counter invoice-id)
        
        (ok invoice-id)
    )
)

;; Pay an invoice
(define-public (pay-invoice (invoice-id uint))
    (let
        (
            (caller tx-sender)
            (invoice-info (unwrap! (map-get? invoices invoice-id) err-not-found))
            (current-time (var-get time-counter))
        )
        ;; Validations
        (asserts! (is-eq caller (get customer invoice-info)) err-unauthorized)
        (asserts! (is-eq (get status invoice-info) status-pending) err-already-processed)
        (asserts! (<= current-time (get due-date invoice-info)) err-expired)
        
        ;; Process payment
        (let
            (
                (payment-id (try! (process-payment 
                    (get tenant-id invoice-info)
                    (get merchant invoice-info)
                    (get amount invoice-info)
                    "Invoice Payment"
                    (get description invoice-info)
                )))
            )
            ;; Update invoice
            (map-set invoices invoice-id
                (merge invoice-info {
                    status: status-completed,
                    paid-at: (some current-time),
                    payment-id: (some payment-id)
                })
            )
            
            (ok payment-id)
        )
    )
)

;; Create a subscription
(define-public (create-subscription
    (tenant-id uint)
    (subscriber principal)
    (amount uint)
    (billing-period uint))
    (let
        (
            (caller tx-sender)
            (tenant-info (unwrap! (map-get? tenants tenant-id) err-invalid-tenant))
            (sub-id (+ (var-get subscription-counter) u1))
            (current-time (var-get time-counter))
            (next-billing (+ current-time billing-period))
        )
        ;; Validations
        (asserts! (is-eq caller (get owner tenant-info)) err-unauthorized)
        (asserts! (get is-active tenant-info) err-tenant-suspended)
        (asserts! (>= amount min-payment-amount) err-invalid-amount)
        (asserts! (> billing-period u0) err-invalid-period)
        
        ;; Create subscription
        (map-set subscriptions sub-id {
            tenant-id: tenant-id,
            merchant: caller,
            subscriber: subscriber,
            amount: amount,
            billing-period: billing-period,
            next-billing: next-billing,
            status: sub-active,
            total-payments: u0,
            created-at: current-time,
            cancelled-at: none
        })
        
        (var-set subscription-counter sub-id)
        
        (ok sub-id)
    )
)

;; Process subscription payment
(define-public (process-subscription-payment (sub-id uint))
    (let
        (
            (caller tx-sender)
            (sub-info (unwrap! (map-get? subscriptions sub-id) err-not-found))
            (current-time (var-get time-counter))
        )
        ;; Validations
        (asserts! (is-eq caller (get subscriber sub-info)) err-unauthorized)
        (asserts! (is-eq (get status sub-info) sub-active) err-invalid-status)
        (asserts! (>= current-time (get next-billing sub-info)) err-not-ready)
        
        ;; Process payment
        (let
            (
                (payment-id (try! (process-payment
                    (get tenant-id sub-info)
                    (get merchant sub-info)
                    (get amount sub-info)
                    "Subscription Payment"
                    u"Recurring subscription charge"
                )))
                (payment-num (+ (get total-payments sub-info) u1))
            )
            ;; Record subscription payment
            (map-set subscription-payments {sub-id: sub-id, payment-num: payment-num} {
                amount: (get amount sub-info),
                paid-at: current-time,
                payment-id: payment-id
            })
            
            ;; Update subscription
            (map-set subscriptions sub-id
                (merge sub-info {
                    next-billing: (+ current-time (get billing-period sub-info)),
                    total-payments: payment-num
                })
            )
            
            (ok payment-id)
        )
    )
)

;; Cancel subscription
(define-public (cancel-subscription (sub-id uint))
    (let
        (
            (caller tx-sender)
            (sub-info (unwrap! (map-get? subscriptions sub-id) err-not-found))
            (current-time (var-get time-counter))
        )
        ;; Only subscriber or merchant can cancel
        (asserts! (or 
            (is-eq caller (get subscriber sub-info))
            (is-eq caller (get merchant sub-info))
        ) err-unauthorized)
        
        (asserts! (is-eq (get status sub-info) sub-active) err-invalid-status)
        
        ;; Update subscription status
        (map-set subscriptions sub-id
            (merge sub-info {
                status: sub-cancelled,
                cancelled-at: (some current-time)
            })
        )
        
        (ok true)
    )
)

;; Create escrow
(define-public (create-escrow
    (tenant-id uint)
    (recipient principal)
    (amount uint)
    (release-delay uint)
    (arbiter (optional principal)))
    (let
        (
            (caller tx-sender)
            (tenant-info (unwrap! (map-get? tenants tenant-id) err-invalid-tenant))
            (escrow-id (+ (var-get escrow-counter) u1))
            (current-time (var-get time-counter))
            (release-time (+ current-time release-delay))
        )
        ;; Validations
        (asserts! (get is-active tenant-info) err-tenant-suspended)
        (asserts! (>= amount min-escrow-amount) err-invalid-amount)
        
        ;; Transfer to escrow (contract)
        (try! (stx-transfer? amount caller (as-contract tx-sender)))
        
        ;; Create escrow record
        (map-set escrows escrow-id {
            tenant-id: tenant-id,
            sender: caller,
            recipient: recipient,
            amount: amount,
            release-time: release-time,
            arbiter: arbiter,
            status: status-pending,
            created-at: current-time,
            released-at: none
        })
        
        (var-set escrow-counter escrow-id)
        
        (ok escrow-id)
    )
)

;; Release escrow
(define-public (release-escrow (escrow-id uint))
    (let
        (
            (caller tx-sender)
            (escrow-info (unwrap! (map-get? escrows escrow-id) err-not-found))
            (current-time (var-get time-counter))
        )
        ;; Validations
        (asserts! (is-eq (get status escrow-info) status-pending) err-already-processed)
        
        ;; Check authorization
        (asserts! (or
            (and 
                (>= current-time (get release-time escrow-info))
                (or (is-eq caller (get sender escrow-info)) (is-eq caller (get recipient escrow-info)))
            )
            (is-eq (some caller) (get arbiter escrow-info))
        ) err-unauthorized)
        
        ;; Transfer to recipient
        (try! (as-contract (stx-transfer? (get amount escrow-info) tx-sender (get recipient escrow-info))))
        
        ;; Update escrow status
        (map-set escrows escrow-id
            (merge escrow-info {
                status: status-completed,
                released-at: (some current-time)
            })
        )
        
        (ok true)
    )
)

;; Refund escrow (only by arbiter or if not yet release time)
(define-public (refund-escrow (escrow-id uint))
    (let
        (
            (caller tx-sender)
            (escrow-info (unwrap! (map-get? escrows escrow-id) err-not-found))
            (current-time (var-get time-counter))
        )
        ;; Validations
        (asserts! (is-eq (get status escrow-info) status-pending) err-already-processed)
        
        ;; Check authorization - only arbiter or sender before release time
        (asserts! (or
            (is-eq (some caller) (get arbiter escrow-info))
            (and
                (is-eq caller (get sender escrow-info))
                (< current-time (get release-time escrow-info))
            )
        ) err-unauthorized)
        
        ;; Refund to sender
        (try! (as-contract (stx-transfer? (get amount escrow-info) tx-sender (get sender escrow-info))))
        
        ;; Update escrow status
        (map-set escrows escrow-id
            (merge escrow-info {
                status: status-refunded,
                released-at: (some current-time)
            })
        )
        
        (ok true)
    )
)

;; Raise a dispute
(define-public (raise-dispute (payment-id uint) (reason (string-utf8 500)))
    (let
        (
            (caller tx-sender)
            (payment-info (unwrap! (map-get? payments payment-id) err-not-found))
            (current-time (var-get time-counter))
        )
        ;; Only payer or recipient can raise dispute
        (asserts! (or
            (is-eq caller (get payer payment-info))
            (is-eq caller (get recipient payment-info))
        ) err-unauthorized)
        
        ;; Check payment is completed
        (asserts! (is-eq (get status payment-info) status-completed) err-invalid-status)
        
        ;; Create dispute
        (map-set disputes payment-id {
            raised-by: caller,
            reason: reason,
            raised-at: current-time,
            resolved: false,
            resolution: none
        })
        
        ;; Update payment status
        (map-set payments payment-id
            (merge payment-info {status: status-disputed})
        )
        
        (ok true)
    )
)

;; Tenant withdraws their balance
(define-public (withdraw-tenant-balance (tenant-id uint) (amount uint))
    (let
        (
            (caller tx-sender)
            (tenant-info (unwrap! (map-get? tenants tenant-id) err-invalid-tenant))
            (current-balance (default-to u0 (map-get? tenant-balances tenant-id)))
        )
        ;; Validations
        (asserts! (is-eq caller (get owner tenant-info)) err-unauthorized)
        (asserts! (<= amount current-balance) err-insufficient-balance)
        
        ;; Transfer to tenant owner
        (try! (as-contract (stx-transfer? amount tx-sender caller)))
        
        ;; Update balance
        (map-set tenant-balances tenant-id (- current-balance amount))
        
        (ok true)
    )
)

;; Increment time counter (simulates time passing)
(define-public (increment-time (amount uint))
    (begin
        (var-set time-counter (+ (var-get time-counter) amount))
        (ok (var-get time-counter))
    )
)

;; Admin: Toggle tenant status
(define-public (toggle-tenant-status (tenant-id uint))
    (let
        (
            (tenant-info (unwrap! (map-get? tenants tenant-id) err-invalid-tenant))
        )
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        
        (map-set tenants tenant-id
            (merge tenant-info {
                is-active: (not (get is-active tenant-info))
            })
        )
        
        (ok true)
    )
)

;; Admin: Withdraw platform revenue
(define-public (withdraw-platform-revenue (amount uint))
    (begin
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        (asserts! (<= amount (var-get total-platform-revenue)) err-insufficient-balance)
        
        (try! (as-contract (stx-transfer? amount tx-sender contract-owner)))
        
        (ok true)
    )
)