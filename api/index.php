<?php
declare(strict_types=1);

require __DIR__ . '/database.php';

date_default_timezone_set('Asia/Jakarta');
ini_set('display_errors', '0');
ini_set('log_errors', '1');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

session_name('MASTER_BAN_SESSION');
session_set_cookie_params([
    'httponly' => true,
    'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
    'samesite' => 'Strict',
    'path' => '/',
]);
session_start();
if (!isset($_SESSION['csrf'])) {
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
}

function respond(int $status, array $payload): void
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function request_data(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }

    $data = json_decode($raw, true);
    if (!is_array($data) || json_last_error() !== JSON_ERROR_NONE) {
        respond(400, ['error' => 'Format JSON tidak valid.']);
    }
    return $data;
}

function require_csrf(): void
{
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($token) || !hash_equals((string)$_SESSION['csrf'], $token)) {
        respond(403, ['error' => 'Sesi keamanan tidak valid. Muat ulang halaman lalu coba kembali.']);
    }
}

function current_user(mysqli $db): ?array
{
    if (!isset($_SESSION['user']['id'])) {
        return null;
    }
    $id = (int)$_SESSION['user']['id'];
    $statement = $db->prepare(
        'SELECT id, username, display_name, role FROM users WHERE id = ? AND is_active = 1 LIMIT 1'
    );
    $statement->bind_param('i', $id);
    $statement->execute();
    $user = $statement->get_result()->fetch_assoc();
    if (!$user) {
        unset($_SESSION['user']);
        return null;
    }
    $_SESSION['user'] = [
        'id' => (int)$user['id'],
        'username' => $user['username'],
        'name' => $user['display_name'],
        'role' => $user['role'],
    ];
    return $_SESSION['user'];
}

function require_user(mysqli $db): array
{
    $user = current_user($db);
    if ($user === null) {
        respond(401, ['error' => 'Sesi login berakhir. Silakan masuk kembali.']);
    }
    return $user;
}

function require_admin(mysqli $db): array
{
    $user = require_user($db);
    if ($user['role'] !== 'admin') {
        respond(403, ['error' => 'Akses hanya tersedia untuk admin.']);
    }
    return $user;
}

function is_admin(mysqli $db): bool
{
    $user = current_user($db);
    return $user !== null && $user['role'] === 'admin';
}

function product_payload(array $data): array
{
    $code = strtoupper(trim((string)($data['code'] ?? '')));
    $brand = trim((string)($data['brand'] ?? ''));
    $name = trim((string)($data['name'] ?? ''));
    $size = trim((string)($data['size'] ?? ''));
    $type = (string)($data['type'] ?? '');
    $price = filter_var($data['price'] ?? null, FILTER_VALIDATE_INT);
    $durability = filter_var($data['durability'] ?? null, FILTER_VALIDATE_INT);
    $comfort = filter_var($data['comfort'] ?? null, FILTER_VALIDATE_INT);
    $grip = filter_var($data['grip'] ?? null, FILTER_VALIDATE_INT);
    $stock = filter_var($data['stock'] ?? null, FILTER_VALIDATE_INT);

    if (!preg_match('/^[A-Z0-9._-]{1,32}$/', $code) ||
        $brand === '' || mb_strlen($brand) > 80 ||
        $name === '' || mb_strlen($name) > 120 ||
        $size === '' || mb_strlen($size) > 30 ||
        !in_array($type, ['Tubeless', 'Tube Type'], true) ||
        $price === false || $price < 1 ||
        $durability === false || $durability < 1 || $durability > 5 ||
        $comfort === false || $comfort < 1 || $comfort > 5 ||
        $grip === false || $grip < 1 || $grip > 5 ||
        $stock === false || $stock < 0) {
        respond(422, ['error' => 'Data produk tidak valid. Periksa kembali semua kolom.']);
    }

    return compact('code', 'brand', 'name', 'size', 'type', 'price', 'durability', 'comfort', 'grip', 'stock');
}

function products_response(mysqli $db): array
{
    $where = is_admin($db) ? '' : ' WHERE is_active = 1';
    $result = $db->query(
        'SELECT code, brand, name, size, type, price, durability, comfort, grip, stock, is_active '
        . 'FROM products' . $where . ' ORDER BY brand, name, size'
    );
    $products = [];
    while ($row = $result->fetch_assoc()) {
        $products[] = [
            'code' => $row['code'],
            'brand' => $row['brand'],
            'name' => $row['name'],
            'size' => $row['size'],
            'type' => $row['type'],
            'price' => (int)$row['price'],
            'durability' => (int)$row['durability'],
            'comfort' => (int)$row['comfort'],
            'grip' => (int)$row['grip'],
            'stock' => (int)$row['stock'],
            'active' => (bool)$row['is_active'],
        ];
    }

    $setting = $db->query("SELECT setting_value FROM settings WHERE setting_key = 'installation_fee'")->fetch_assoc();
    return [
        'products' => $products,
        'installationFee' => $setting ? (int)$setting['setting_value'] : 25000,
    ];
}

function route_request(mysqli $db, string $route, string $method): void
{
    if ($route === 'me' && $method === 'GET') {
        $user = current_user($db);
        respond(200, [
            'user' => $user === null ? null : [
                'username' => $user['username'],
                'name' => $user['name'],
                'role' => $user['role'],
            ],
            'csrf' => $_SESSION['csrf'],
        ]);
    }

    if ($route === 'login' && $method === 'POST') {
        require_csrf();
        $data = request_data();
        $username = trim((string)($data['username'] ?? ''));
        $password = (string)($data['password'] ?? '');
        $statement = $db->prepare(
            'SELECT id, username, display_name, password_hash, role '
            . 'FROM users WHERE username = ? AND is_active = 1 LIMIT 1'
        );
        $statement->bind_param('s', $username);
        $statement->execute();
        $user = $statement->get_result()->fetch_assoc();
        if (!$user || !password_verify($password, $user['password_hash'])) {
            respond(401, ['error' => 'Nama pengguna atau kata sandi tidak sesuai.']);
        }

        session_regenerate_id(true);
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        $_SESSION['user'] = [
            'id' => (int)$user['id'],
            'username' => $user['username'],
            'name' => $user['display_name'],
            'role' => $user['role'],
        ];
        respond(200, [
            'user' => [
                'username' => $user['username'],
                'name' => $user['display_name'],
                'role' => $user['role'],
            ],
            'csrf' => $_SESSION['csrf'],
        ]);
    }

    if ($route === 'register' && $method === 'POST') {
        require_csrf();
        $data = request_data();
        $username = strtolower(trim((string)($data['username'] ?? '')));
        $displayName = trim((string)($data['name'] ?? ''));
        $password = (string)($data['password'] ?? '');
        if (!preg_match('/^[a-z0-9._-]{3,40}$/', $username) ||
            $displayName === '' || mb_strlen($displayName) > 100 ||
            strlen($password) < 10 || strlen($password) > 72) {
            respond(422, ['error' => 'Data akun tidak valid. Username 3-40 karakter, nama maksimal 100 karakter, dan password 10-72 byte.']);
        }

        $passwordHash = password_hash($password, PASSWORD_DEFAULT);
        $role = 'member';
        $statement = $db->prepare(
            'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
        );
        $statement->bind_param('ssss', $username, $displayName, $passwordHash, $role);
        try {
            $statement->execute();
        } catch (mysqli_sql_exception $error) {
            if ($error->getCode() === 1062) {
                respond(409, ['error' => 'Username sudah digunakan. Silakan pilih username lain.']);
            }
            throw $error;
        }

        session_regenerate_id(true);
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        $_SESSION['user'] = [
            'id' => (int)$db->insert_id,
            'username' => $username,
            'name' => $displayName,
            'role' => $role,
        ];
        respond(201, [
            'user' => [
                'username' => $username,
                'name' => $displayName,
                'role' => $role,
            ],
            'csrf' => $_SESSION['csrf'],
        ]);
    }

    if ($route === 'logout' && $method === 'POST') {
        require_csrf();
        $_SESSION = [];
        session_regenerate_id(true);
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        respond(200, ['ok' => true, 'csrf' => $_SESSION['csrf']]);
    }

    if ($route === 'products' && $method === 'GET') {
        respond(200, products_response($db));
    }

    if ($route === 'products' && $method === 'POST') {
        require_admin($db);
        require_csrf();
        $product = product_payload(request_data());
        $statement = $db->prepare(
            'INSERT INTO products (code, brand, name, size, type, price, durability, comfort, grip, stock, is_active) '
            . 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)'
        );
        $statement->bind_param(
            'sssssiiiii',
            $product['code'], $product['brand'], $product['name'], $product['size'], $product['type'],
            $product['price'], $product['durability'], $product['comfort'], $product['grip'], $product['stock']
        );
        try {
            $statement->execute();
        } catch (mysqli_sql_exception $error) {
            if ($error->getCode() === 1062) {
                respond(409, ['error' => 'Kode produk sudah digunakan.']);
            }
            throw $error;
        }
        respond(201, ['product' => $product + ['active' => true]]);
    }

    if ($route === 'product' && $method === 'PATCH') {
        require_admin($db);
        require_csrf();
        $code = strtoupper(trim((string)($_GET['code'] ?? '')));
        if ($code === '') {
            respond(400, ['error' => 'Kode produk wajib diisi.']);
        }
        $data = request_data();

        if (array_key_exists('active', $data) && count($data) === 1) {
            if (!is_bool($data['active'])) {
                respond(422, ['error' => 'Status aktif tidak valid.']);
            }
            $active = (int)$data['active'];
            $statement = $db->prepare('UPDATE products SET is_active = ? WHERE code = ?');
            $statement->bind_param('is', $active, $code);
            $statement->execute();
            if ($statement->affected_rows === 0) {
                $check = $db->prepare('SELECT code FROM products WHERE code = ? LIMIT 1');
                $check->bind_param('s', $code);
                $check->execute();
                if (!$check->get_result()->fetch_assoc()) {
                    respond(404, ['error' => 'Produk tidak ditemukan.']);
                }
            }
            respond(200, ['ok' => true]);
        }

        $data['code'] = $code;
        $product = product_payload($data);
        $statement = $db->prepare(
            'UPDATE products SET brand = ?, name = ?, size = ?, type = ?, price = ?, '
            . 'durability = ?, comfort = ?, grip = ?, stock = ? WHERE code = ?'
        );
        $statement->bind_param(
            'ssssiiiiis',
            $product['brand'], $product['name'], $product['size'], $product['type'], $product['price'],
            $product['durability'], $product['comfort'], $product['grip'], $product['stock'], $product['code']
        );
        $statement->execute();
        if ($statement->affected_rows === 0) {
            $check = $db->prepare('SELECT code FROM products WHERE code = ? LIMIT 1');
            $check->bind_param('s', $code);
            $check->execute();
            if (!$check->get_result()->fetch_assoc()) {
                respond(404, ['error' => 'Produk tidak ditemukan.']);
            }
        }
        respond(200, ['product' => $product]);
    }

    if ($route === 'orders' && $method === 'POST') {
        $user = require_user($db);
        require_csrf();
        $data = request_data();
        $items = $data['items'] ?? null;
        if (!is_array($items) || count($items) < 1 || count($items) > 50) {
            respond(422, ['error' => 'Keranjang kosong atau jumlah item tidak valid.']);
        }
        $quantities = [];
        foreach ($items as $item) {
            if (!is_array($item)) {
                respond(422, ['error' => 'Format keranjang tidak valid.']);
            }
            $code = strtoupper(trim((string)($item['code'] ?? '')));
            $quantity = filter_var($item['qty'] ?? null, FILTER_VALIDATE_INT);
            if ($code === '' || $quantity === false || $quantity < 1) {
                respond(422, ['error' => 'Data jumlah ban tidak valid.']);
            }
            $quantities[$code] = ($quantities[$code] ?? 0) + $quantity;
        }

        $customerName = trim((string)($data['customerName'] ?? ''));
        if ($customerName === '') {
            $customerName = $user['name'];
        }
        if (mb_strlen($customerName) > 100) {
            respond(422, ['error' => 'Nama pelanggan maksimal 100 karakter.']);
        }
        $feeRow = $db->query("SELECT setting_value FROM settings WHERE setting_key = 'installation_fee'")->fetch_assoc();
        $installationFee = $feeRow ? (int)$feeRow['setting_value'] : 25000;

        $orderItems = [];
        $subtotal = 0;
        $installationTotal = 0;
        $db->begin_transaction();
        try {
            $findProduct = $db->prepare(
                'SELECT code, brand, name, size, price, stock FROM products '
                . 'WHERE code = ? AND is_active = 1 FOR UPDATE'
            );
            foreach ($quantities as $code => $quantity) {
                $findProduct->bind_param('s', $code);
                $findProduct->execute();
                $product = $findProduct->get_result()->fetch_assoc();
                if (!$product) {
                    $db->rollback();
                    respond(409, ['error' => 'Salah satu produk sudah tidak aktif. Muat ulang katalog.']);
                }
                if ((int)$product['stock'] < $quantity) {
                    $db->rollback();
                    respond(409, ['error' => 'Stok ' . $product['brand'] . ' ' . $product['name'] . ' tidak mencukupi.']);
                }
                $lineSubtotal = (int)$product['price'] * $quantity;
                $lineInstallation = $installationFee * $quantity;
                $subtotal += $lineSubtotal;
                $installationTotal += $lineInstallation;
                $orderItems[] = [
                    'code' => $product['code'],
                    'name' => $product['brand'] . ' ' . $product['name'],
                    'size' => $product['size'],
                    'unitPrice' => (int)$product['price'],
                    'qty' => $quantity,
                    'installationFee' => $installationFee,
                    'lineTotal' => $lineSubtotal + $lineInstallation,
                ];
            }

            $orderNumber = 'MB' . date('ymdHis') . random_int(10, 99);
            $total = $subtotal + $installationTotal;
            $insertOrder = $db->prepare(
                "INSERT INTO orders (order_number, created_by, customer_name, product_subtotal, installation_total, total) "
                . "VALUES (?, ?, ?, ?, ?, ?)"
            );
            $insertOrder->bind_param('sisiii', $orderNumber, $user['id'], $customerName, $subtotal, $installationTotal, $total);
            $insertOrder->execute();
            $orderId = $db->insert_id;

            $insertItem = $db->prepare(
                'INSERT INTO order_items (order_id, product_code, product_name, size, unit_price, quantity, installation_fee, line_total) '
                . 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $updateStock = $db->prepare('UPDATE products SET stock = stock - ? WHERE code = ?');
            foreach ($orderItems as $item) {
                $insertItem->bind_param(
                    'isssiiii',
                    $orderId, $item['code'], $item['name'], $item['size'], $item['unitPrice'],
                    $item['qty'], $item['installationFee'], $item['lineTotal']
                );
                $insertItem->execute();
                $updateStock->bind_param('is', $item['qty'], $item['code']);
                $updateStock->execute();
            }
            $db->commit();
        } catch (mysqli_sql_exception $error) {
            $db->rollback();
            throw $error;
        }

        respond(201, [
            'order' => [
                'number' => $orderNumber,
                'customerName' => $customerName,
                'createdAt' => date('c'),
                'subtotal' => $subtotal,
                'installationTotal' => $installationTotal,
                'total' => $total,
                'items' => $orderItems,
            ],
        ]);
    }

    if ($route === 'orders' && $method === 'GET') {
        require_admin($db);
        $result = $db->query(
            'SELECT o.order_number, o.customer_name, o.product_subtotal, o.installation_total, o.total, o.status, o.created_at, u.username '
            . 'FROM orders o JOIN users u ON u.id = o.created_by ORDER BY o.id DESC LIMIT 100'
        );
        respond(200, ['orders' => $result->fetch_all(MYSQLI_ASSOC)]);
    }

    respond(404, ['error' => 'Endpoint tidak ditemukan.']);
}

try {
    $db = database();
    $route = (string)($_GET['route'] ?? '');
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    route_request($db, $route, $method);
} catch (mysqli_sql_exception $error) {
    error_log('Master Ban API database error: ' . $error->getMessage());
    respond(500, ['error' => 'Terjadi kesalahan database. Periksa database XAMPP dan log PHP.']);
}
