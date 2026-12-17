<?php
// Router for `php -S` serving a website branch worktree (build/run_branch.sh --site <branch>):
// the same fallback as the ServBay/prod nginx vhost, `try_files $uri $uri/ /index.php`.
$path = rawurldecode((string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH));
$file = $_SERVER['DOCUMENT_ROOT'] . $path;
if ($path !== '/' && (is_file($file) || is_dir($file))) return false;   // real file or folder: serve it
if ($path === '/') return false;                                          // the folder's own index.php
$_SERVER['SCRIPT_NAME'] = '/index.php';
$_SERVER['SCRIPT_FILENAME'] = $_SERVER['DOCUMENT_ROOT'] . '/index.php';
chdir($_SERVER['DOCUMENT_ROOT']);
require $_SERVER['DOCUMENT_ROOT'] . '/index.php';
