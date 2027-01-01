import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/json_parse.dart';
import '../../core/widgets/common_widgets.dart';

class PharmacistBillingScreen extends ConsumerStatefulWidget {
  const PharmacistBillingScreen({super.key});

  @override
  ConsumerState<PharmacistBillingScreen> createState() =>
      _PharmacistBillingScreenState();
}

class _PharmacistBillingScreenState
    extends ConsumerState<PharmacistBillingScreen> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _inventory = [];
  List<Map<String, dynamic>> _bills = [];
  List<Map<String, dynamic>> _transactions = [];

  final Map<int, int> _cart = {}; // inventory_id -> quantity
  final _customerNameCtrl = TextEditingController();
  String _draftIdempotencyKey = const Uuid().v4();
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _fetchAll();
  }

  @override
  void dispose() {
    _customerNameCtrl.dispose();
    super.dispose();
  }

  Future<void> _fetchAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);
      final responses = await Future.wait([
        api.dio.get('/inventory'),
        api.dio.get('/bills'),
        api.dio.get('/bills/transactions'),
      ]);
      if (!mounted) return;
      setState(() {
        _inventory = List<Map<String, dynamic>>.from(
            responses[0].data['inventory'] ?? []);
        _bills =
            List<Map<String, dynamic>>.from(responses[1].data['bills'] ?? []);
        _transactions = List<Map<String, dynamic>>.from(
            responses[2].data['transactions'] ?? []);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() {
        _error = err.message;
        _loading = false;
      });
    }
  }

  Future<void> _checkoutWalkIn() async {
    if (_cart.isEmpty) return;
    setState(() => _submitting = true);
    try {
      await ref.read(apiClientProvider).dio.post(
        '/bills',
        data: {
          'idempotency_key': _draftIdempotencyKey,
          if (_customerNameCtrl.text.trim().isNotEmpty)
            'customer_name': _customerNameCtrl.text.trim(),
          'items': _cart.entries
              .map((e) => {'inventory_id': e.key, 'quantity': e.value})
              .toList(),
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Bill generated and stock deducted!')),
        );
      }
      setState(() {
        _cart.clear();
        _customerNameCtrl.clear();
        _draftIdempotencyKey = const Uuid().v4();
        _submitting = false;
      });
      await _fetchAll();
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() => _submitting = false);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const LoadingView();
    if (_error != null) return ErrorView(message: _error!, onRetry: _fetchAll);

    return DefaultTabController(
      length: 3,
      child: Column(
        children: [
          const TabBar(
            tabs: [
              Tab(text: 'New Walk-in Bill'),
              Tab(text: 'Sales History'),
              Tab(text: 'Stock Ledger'),
            ],
          ),
          Expanded(
            child: TabBarView(
              children: [
                _buildWalkInTab(),
                _buildSalesTab(),
                _buildLedgerTab(),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildWalkInTab() {
    final sellable = _inventory
        .where((i) => safeInt(i['available_qty']) > 0)
        .toList();

    double total = 0;
    for (final entry in _cart.entries) {
      final inv = _inventory.firstWhere(
        (i) => i['inventory_id'] == entry.key,
        orElse: () => {},
      );
      if (inv.isNotEmpty) {
        total += (double.tryParse(inv['unit_price'].toString()) ?? 0) *
            entry.value;
      }
    }

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.all(12),
          child: TextField(
            controller: _customerNameCtrl,
            decoration: const InputDecoration(
              labelText: 'Customer Name (Optional Walk-in)',
              border: OutlineInputBorder(),
            ),
          ),
        ),
        Expanded(
          child: sellable.isEmpty
              ? const EmptyView(
                  icon: Icons.point_of_sale,
                  title: 'No available stock to bill',
                )
              : ListView.builder(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  itemCount: sellable.length,
                  itemBuilder: (ctx, i) {
                    final item = sellable[i];
                    final id = safeInt(item['inventory_id']);
                    final avail = safeInt(item['available_qty']);
                    final inCart = _cart[id] ?? 0;

                    return Card(
                      child: ListTile(
                        title: Text(
                            '${item['brand_name']} (${item['strength']})'),
                        subtitle: Text(
                          'Batch ${item['batch_number']} • Avail: $avail • ₹${item['unit_price']}',
                        ),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            IconButton(
                              icon: const Icon(Icons.remove_circle_outline),
                              onPressed: inCart > 0
                                  ? () => setState(() {
                                        if (inCart == 1) {
                                          _cart.remove(id);
                                        } else {
                                          _cart[id] = inCart - 1;
                                        }
                                      })
                                  : null,
                            ),
                            Text('$inCart',
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold)),
                            IconButton(
                              icon: const Icon(Icons.add_circle_outline),
                              onPressed: inCart < avail
                                  ? () => setState(() => _cart[id] = inCart + 1)
                                  : null,
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Theme.of(context).colorScheme.surfaceContainerHighest,
          ),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  'Total: ₹${total.toStringAsFixed(2)}',
                  style: Theme.of(context)
                      .textTheme
                      .titleLarge
                      ?.copyWith(fontWeight: FontWeight.bold),
                ),
              ),
              FilledButton(
                onPressed: _cart.isEmpty || _submitting ? null : _checkoutWalkIn,
                child: _submitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Generate Bill'),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildSalesTab() {
    if (_bills.isEmpty) {
      return const EmptyView(
        icon: Icons.receipt_long_outlined,
        title: 'No bills generated yet',
      );
    }

    return RefreshIndicator(
      onRefresh: _fetchAll,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: _bills.length,
        itemBuilder: (ctx, i) {
          final b = _bills[i];
          final items = List<Map<String, dynamic>>.from(b['items'] ?? []);
          final customer = b['patient_name'] ?? b['customer_name'] ?? 'Walk-in';
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('Bill #${b['bill_id']} • $customer',
                          style: const TextStyle(fontWeight: FontWeight.bold)),
                      Text('₹${b['total_amount']}',
                          style: const TextStyle(
                              fontWeight: FontWeight.bold, fontSize: 16)),
                    ],
                  ),
                  Text(
                    (b['billed_at'] ?? '').toString().split('.').first,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const Divider(),
                  ...items.map(
                    (it) => Text(
                      '• ${it['brand_name']} (${it['batch_number']}) × ${it['quantity']} @ ₹${it['unit_price']}',
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildLedgerTab() {
    if (_transactions.isEmpty) {
      return const EmptyView(
        icon: Icons.history,
        title: 'No stock transactions yet',
      );
    }
    return RefreshIndicator(
      onRefresh: _fetchAll,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: _transactions.length,
        itemBuilder: (ctx, i) {
          final t = _transactions[i];
          final change = safeInt(t['qty_change']);
          final sign = change > 0 ? '+$change' : '$change';

          return ListTile(
            leading: Icon(
              change >= 0 ? Icons.arrow_upward : Icons.arrow_downward,
              color: change >= 0 ? Colors.green : Colors.red,
            ),
            title: Text('${t['brand_name']} (${t['batch_number']})'),
            subtitle: Text('${t['type']} • ${t['notes'] ?? ''}'),
            trailing: Text(
              sign,
              style: TextStyle(
                fontWeight: FontWeight.bold,
                color: change >= 0 ? Colors.green : Colors.red,
              ),
            ),
          );
        },
      ),
    );
  }
}
