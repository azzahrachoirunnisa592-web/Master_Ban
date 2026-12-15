<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/database.php';

$db = database();
$existingAdmin = (int)$db->query("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1")
    ->fetch_assoc()['total'];
if ($existingAdmin > 0) {
    fwrite(STDERR, "Admin aktif sudah ada. Skrip ini hanya membuat admin pertama.\n");
    exit(1);
}

function prompt(string $label): string
{
    fwrite(STDOUT, $label);
    $value = fgets(STDIN);
    return $value === false ? '' : trim($value);
}

$username = strtolower(prompt('Username admin (3-40 karakter): '));
if (!preg_match('/^[a-z0-9._-]{3,40}$/', $username)) {
    fwrite(STDERR, "Username hanya boleh berisi huruf, angka, titik, garis bawah, dan tanda hubung.\n");
    exit(1);
}

$displayName = prompt('Nama admin: ');
if ($displayName === '' || mb_strlen($displayName) > 100) {
    fwrite(STDERR, "Nama admin wajib diisi dan maksimal 100 karakter.\n");
    exit(1);
}

$password = prompt('Password admin (minimal 10 karakter): ');
$confirmation = prompt('Ulangi password: ');
if (strlen($password) < 10 || strlen($password) > 72 || !hash_equals($password, $confirmation)) {
    fwrite(STDERR, "Password harus 10-72 byte dan harus cocok dengan konfirmasi.\n");
    exit(1);
}

$passwordHash = password_hash($password, PASSWORD_DEFAULT);
$role = 'admin';
$statement = $db->prepare(
    'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
);
$statement->bind_param('ssss', $username, $displayName, $passwordHash, $role);
try {
    $statement->execute();
} catch (mysqli_sql_exception $error) {
    if ($error->getCode() === 1062) {
        fwrite(STDERR, "Username sudah digunakan. Pilih username lain.\n");
        exit(1);
    }
    throw $error;
}

fwrite(STDOUT, "Admin berhasil dibuat. Silakan masuk melalui aplikasi.\n");
