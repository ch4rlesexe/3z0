module.exports = {
    testEnvironment: 'node',
    testMatch: ['**/tests/**/*.test.js'],
    setupFiles: ['<rootDir>/tests/test-env.js'],
    setupFilesAfterEnv: ['<rootDir>/tests/jest.setup.js'],
    globalTeardown: '<rootDir>/tests/globalTeardown.js',
    // sanitize-html's parser stack (htmlparser2 >= 11) ships ESM only; Node loads it via
    // require(esm), but Jest 29's module system cannot, so transpile just those packages.
    transform: {
        '[\\\\/]node_modules[\\\\/](htmlparser2|domutils|domhandler|domelementtype|entities|dom-serializer)[\\\\/].+\\.js$': [
            'babel-jest',
            {
                babelrc: false,
                configFile: false,
                sourceType: 'unambiguous',
                plugins: [
                    '@babel/plugin-transform-export-namespace-from',
                    '@babel/plugin-transform-modules-commonjs',
                ],
            },
        ],
        '\\.[jt]sx?$': 'babel-jest',
    },
    transformIgnorePatterns: [
        '[\\\\/]node_modules[\\\\/](?!(htmlparser2|domutils|domhandler|domelementtype|entities|dom-serializer)[\\\\/])',
    ],
    // Shared DB pool + server.js module cache — run integration suites serially.
    maxWorkers: 1,
};
