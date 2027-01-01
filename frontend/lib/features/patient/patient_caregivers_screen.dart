import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/json_parse.dart';
import '../../core/widgets/common_widgets.dart';

class PatientCaregiversScreen extends ConsumerStatefulWidget {
  const PatientCaregiversScreen({super.key});

  @override
  ConsumerState<PatientCaregiversScreen> createState() =>
      _PatientCaregiversScreenState();
}

class _PatientCaregiversScreenState
    extends ConsumerState<PatientCaregiversScreen> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _links = [];

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  Future<void> _fetch() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).dio.get('/caregivers/links');
      if (!mounted) return;
      setState(() {
        _links = List<Map<String, dynamic>>.from(res.data['links'] ?? []);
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

  Future<void> _respond(int linkId, String status) async {
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/caregivers/links/$linkId',
        data: {'status': status},
      );
      await _fetch();
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Future<void> _remove(int linkId) async {
    try {
      await ref.read(apiClientProvider).dio.delete('/caregivers/links/$linkId');
      await _fetch();
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const LoadingView();
    if (_error != null) return ErrorView(message: _error!, onRetry: _fetch);
    if (_links.isEmpty) {
      return RefreshIndicator(
        onRefresh: _fetch,
        child: ListView(
          children: const [
            SizedBox(height: 120),
            EmptyView(
              icon: Icons.family_restroom,
              title: 'No caregiver links',
              subtitle:
                  'When a caregiver requests access using your email or phone, approve them here.',
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _fetch,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: _links.length,
        itemBuilder: (ctx, i) {
          final l = _links[i];
          final status = (l['status'] ?? '').toString();
          final linkId = safeInt(l['link_id']);

          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          (l['caregiver_name'] ?? 'Caregiver').toString(),
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                      StatusBadge(status: status),
                    ],
                  ),
                  Text('${l['caregiver_email'] ?? l['caregiver_phone'] ?? ''}'),
                  const SizedBox(height: 8),
                  if (status == 'PENDING')
                    Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        OutlinedButton(
                          onPressed: () => _respond(linkId, 'REJECTED'),
                          child: const Text('Reject'),
                        ),
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: () => _respond(linkId, 'APPROVED'),
                          child: const Text('Approve'),
                        ),
                      ],
                    )
                  else
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => _remove(linkId),
                        child: const Text('Remove Access'),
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
}
