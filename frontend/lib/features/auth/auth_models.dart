import '../../core/utils/json_parse.dart';

class UserModel {
  final int userId;
  final String fullName;
  final String? email;
  final String? phone;
  final String role;

  const UserModel({
    required this.userId,
    required this.fullName,
    this.email,
    this.phone,
    required this.role,
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      userId: safeInt(json['user_id']),
      fullName: (json['full_name'] ?? '').toString(),
      email: json['email']?.toString(),
      phone: json['phone']?.toString(),
      role: (json['role'] ?? 'PATIENT').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'user_id': userId,
        'full_name': fullName,
        'email': email,
        'phone': phone,
        'role': role,
      };
}

class AuthState {
  final bool initializing;
  final bool loading;
  final UserModel? user;
  final String? token;
  final String? error;

  const AuthState({
    this.initializing = true,
    this.loading = false,
    this.user,
    this.token,
    this.error,
  });

  bool get isAuthenticated => user != null && token != null;

  AuthState copyWith({
    bool? initializing,
    bool? loading,
    UserModel? user,
    String? token,
    String? error,
    bool clearUser = false,
    bool clearError = false,
  }) {
    return AuthState(
      initializing: initializing ?? this.initializing,
      loading: loading ?? this.loading,
      user: clearUser ? null : (user ?? this.user),
      token: clearUser ? null : (token ?? this.token),
      error: clearError ? null : (error ?? this.error),
    );
  }
}
