<?php
declare(strict_types=1);

return [
    'host' => getenv('MASTER_BAN_DB_HOST') ?: '127.0.0.1',
    'port' => (int)(getenv('MASTER_BAN_DB_PORT') ?: 3306),
    'database' => getenv('MASTER_BAN_DB_NAME') ?: 'Masterban_metro',
    'username' => getenv('MASTER_BAN_DB_USER') ?: 'root',
    'password' => getenv('MASTER_BAN_DB_PASS') ?: '',
];
