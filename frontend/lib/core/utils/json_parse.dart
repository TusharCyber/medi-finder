int safeInt(dynamic value, [int fallback = 0]) {
  return safeIntOrNull(value) ?? fallback;
}

int? safeIntOrNull(dynamic value) {
  if (value == null) return null;
  if (value is int) return value;
  if (value is num) return value.toInt();
  return num.tryParse(value.toString().trim())?.toInt();
}

double safeDouble(dynamic value, [double fallback = 0.0]) {
  return safeDoubleOrNull(value) ?? fallback;
}

double? safeDoubleOrNull(dynamic value) {
  if (value == null) return null;
  if (value is double) return value;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString().trim());
}
